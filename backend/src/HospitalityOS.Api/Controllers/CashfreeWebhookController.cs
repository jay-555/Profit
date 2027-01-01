using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Options;
using HospitalityOS.Infrastructure.Options;
using Npgsql;

namespace HospitalityOS.Api.Controllers;

[ApiController,AllowAnonymous,Route("api/integrations/cashfree/webhooks")]
public sealed class CashfreeWebhookController(CashfreeGateway gateway,IOptions<CashfreePartnerOptions> options) : ControllerBase
{
    public static bool Signed(byte[] body,string timestamp,string signature,string key)
    {
        if (string.IsNullOrWhiteSpace(key) || !long.TryParse(timestamp,out _) || signature.Length!=44) return false;
        using var hash=IncrementalHash.CreateHMAC(HashAlgorithmName.SHA256,Encoding.UTF8.GetBytes(key.Trim()));
        hash.AppendData(Encoding.UTF8.GetBytes(timestamp));
        hash.AppendData(body);
        Span<byte> provided=stackalloc byte[32];
        return Convert.TryFromBase64String(signature,provided,out var length) && length==32 &&
            CryptographicOperations.FixedTimeEquals(hash.GetHashAndReset(),provided);
    }

    [HttpPost, RequestSizeLimit(262144)]
    public async Task<IActionResult> Receive(CancellationToken ct)
    {
        if (!gateway.Enabled) return NotFound();
        using var stream=new MemoryStream();
        await Request.Body.CopyToAsync(stream,ct);
        var raw=stream.ToArray();
        if (!Signed(raw,Request.Headers["x-webhook-timestamp"].ToString(),
            Request.Headers["x-webhook-signature"].ToString(),options.Value.PartnerApiKey)) return Unauthorized();
        string? merchant,kind,order;
        try
        {
            using var doc=JsonDocument.Parse(raw);
            var root=doc.RootElement;
            kind=root.GetProperty("type").GetString();
            if (kind is not ("PAYMENT_SUCCESS_WEBHOOK" or "PAYMENT_FAILED_WEBHOOK" or
                "PAYMENT_USER_DROPPED_WEBHOOK" or "REFUND_STATUS_WEBHOOK" or "REFUND_STATUS_CHANGED_WEBHOOK")) return Ok();
            merchant=root.GetProperty("merchant").GetProperty("merchant_id").GetString();
            var data=root.GetProperty("data");
            order=(data.TryGetProperty("order",out var o)?o:data.GetProperty("refund")).GetProperty("order_id").GetString();
        }
        catch(Exception e) when(e is JsonException or KeyNotFoundException or InvalidOperationException) { return BadRequest(); }
        if (string.IsNullOrWhiteSpace(merchant) || string.IsNullOrWhiteSpace(order)) return BadRequest();

        // A signed notification schedules a fresh provider lookup. It never credits a bill directly.
        await using var db=gateway.Database();
        await db.OpenAsync(ct);
        await using var cmd=new NpgsqlCommand("""
            WITH received AS (
              INSERT INTO public.payment_webhook_inbox(mode,event_id,merchant,kind,resource_id,processed_at)
              SELECT 'cashfree_sandbox',@id,@merchant,@kind,@order,now() WHERE EXISTS (
                SELECT FROM public.payment_connections WHERE merchant=@merchant AND mode='cashfree_sandbox')
              ON CONFLICT DO NOTHING RETURNING merchant,resource_id
            ), matched AS (
              SELECT a.id FROM received w JOIN public.payment_connections m ON m.merchant=w.merchant
              JOIN public.restaurant_payment_attempts a ON a.connection_id=m.id AND a.provider_order=w.resource_id
              WHERE m.mode='cashfree_sandbox'
            ), wake AS (
              UPDATE public.restaurant_payment_attempts SET next_check=now()
              WHERE id IN (SELECT id FROM matched) AND status='pending'
            ), refunds AS (
              UPDATE public.restaurant_payment_refunds r SET next_check=now()
              FROM public.restaurant_bill_payments p WHERE p.id=r.payment_id AND r.state='submitted'
                AND p.operation_id IN (SELECT id FROM matched)
            )
            SELECT count(*) FROM received
            """,db);
        cmd.Parameters.AddWithValue("id",Convert.ToHexString(SHA256.HashData(raw)));
        cmd.Parameters.AddWithValue("merchant",merchant);
        cmd.Parameters.AddWithValue("kind",kind);
        cmd.Parameters.AddWithValue("order",order);
        await cmd.ExecuteScalarAsync(ct);
        return Ok();
    }
}
