using System.Text.Json;
using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Infrastructure.Persistence;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Npgsql;

namespace HospitalityOS.Api.Controllers;

[ApiController,AllowAnonymous,Route("api/integrations/razorpay/webhooks")]
public sealed class PaymentWebhookController(IConfiguration config,RazorpayClient gateway):ControllerBase
{
    [HttpPost,RequestSizeLimit(262144)]
    public async Task<IActionResult> Receive(CancellationToken ct)
    {
        if(gateway.Mode is null || gateway.Access.Direct) return NotFound();
        using var buffer=new MemoryStream();
        await Request.Body.CopyToAsync(buffer,ct);
        var body=buffer.ToArray();
        var signature=Request.Headers["X-Razorpay-Signature"].ToString();
        if(!RazorpayClient.Signed(body,signature,config["Razorpay:WebhookSecret"]) &&
           !RazorpayClient.Signed(body,signature,config["Razorpay:PreviousWebhookSecret"])) return Unauthorized();
        var eventId=Request.Headers["x-razorpay-event-id"].ToString();
        if(eventId.Length is 0 or > 200) return BadRequest();
        using var doc=JsonDocument.Parse(body);
        var root=doc.RootElement;
        var merchant=root.GetProperty("account_id").GetString();
        var kind=root.GetProperty("event").GetString();
        if(merchant is null || kind is null) return BadRequest();
        var resource=root.GetProperty("payload").TryGetProperty("payment",out var p)
            ? p.GetProperty("entity").GetProperty("order_id").GetString() : null;
        await using var c=gateway.Database();
        await c.OpenAsync(ct);
        await using var tx=await c.BeginNamedTransactionAsync(ct);
        await using var cmd=new NpgsqlCommand("""
            WITH received AS (
              INSERT INTO public.payment_webhook_inbox(mode,event_id,merchant,kind,resource_id)
              VALUES(@mode,@id,@merchant,@kind,@order) ON CONFLICT DO NOTHING RETURNING *
            ), revoked AS (
              UPDATE public.payment_connections SET active=false,credentials=''
              WHERE mode=@mode AND merchant=@merchant AND @kind='account.app.authorization_revoked'
                AND EXISTS(SELECT FROM received)
            )
            UPDATE public.restaurant_payment_attempts a SET next_check=now()
              FROM public.payment_connections c WHERE c.id=a.connection_id AND c.mode=@mode AND c.merchant=@merchant
              AND a.provider_order=@order AND a.status='pending' AND EXISTS(SELECT FROM received)
            """,c,tx);
        cmd.Parameters.AddWithValue("mode",gateway.Mode);
        cmd.Parameters.AddWithValue("merchant",merchant);
        cmd.Parameters.AddWithValue("id",eventId);
        cmd.Parameters.AddWithValue("kind",kind);
        cmd.Parameters.AddWithValue("order",resource??"");
        await cmd.ExecuteNonQueryAsync(ct);
        await tx.CommitAsync(ct);
        return Ok();
    }
}

public sealed class PaymentRecoveryWorker(IServiceScopeFactory scopes,ILogger<PaymentRecoveryWorker> log):BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        using var timer=new PeriodicTimer(TimeSpan.FromSeconds(10));
        while(await timer.WaitForNextTickAsync(ct))
        {
            using var scope=scopes.CreateScope();
            var gateway=scope.ServiceProvider.GetRequiredService<RazorpayClient>();
            if(gateway.Mode is null) return;
            try
            {
                await using var c=gateway.Database();
                await c.OpenAsync(ct);
                // Checkout data is released only after binding an order. A stale unbound attempt cannot be opened.
                await using var expire=new NpgsqlCommand("""
                    UPDATE public.restaurant_payment_attempts a SET status='rejected',resolved_at=now(),reference='unbound'
                    FROM public.payment_connections m WHERE a.connection_id=m.id AND m.mode=@mode
                    AND m.auth_type=@auth AND (@auth='oauth' OR (m.tenant_id=@testTenant AND m.merchant=@fingerprint))
                    AND a.status='creating' AND provider_order IS NULL AND created_at<now()-interval '10 minutes'
                    """,c);
                gateway.BindAccess(expire);
                expire.Parameters.AddWithValue("mode",gateway.Mode);
                await expire.ExecuteNonQueryAsync(ct);
                await using var ack=new NpgsqlCommand("""
                    UPDATE public.payment_webhook_inbox w SET processed_at=now()
                    FROM public.payment_connections c, public.restaurant_payment_attempts a
                    WHERE w.processed_at IS NULL AND w.mode=@mode AND c.mode=w.mode AND c.merchant=w.merchant
                      AND a.connection_id=c.id AND a.provider_order=w.resource_id AND a.status='confirmed'
                      AND w.kind IN ('payment.captured','order.paid','payment.authorized')
                    """,c);
                ack.Parameters.AddWithValue("mode",gateway.Mode);
                if(!gateway.Access.Direct) await ack.ExecuteNonQueryAsync(ct);
                await using var lease=new NpgsqlCommand("""
                    WITH due AS (
                      SELECT a.id FROM public.restaurant_payment_attempts a
                      JOIN public.payment_connections m ON m.id=a.connection_id
                      WHERE m.active AND m.mode=@mode AND m.auth_type=@auth AND (@auth='oauth' OR (m.tenant_id=@testTenant AND m.merchant=@fingerprint)) AND a.status='pending' AND a.next_check<=now()
                      ORDER BY a.next_check LIMIT 5 FOR UPDATE OF a SKIP LOCKED
                    )
                    UPDATE public.restaurant_payment_attempts a SET next_check=now()+interval '90 seconds'
                    FROM due WHERE a.id=due.id
                    RETURNING a.tenant_id,a.outlet_id,a.id,a.bill_id,a.actor,a.operation_id,a.method,a.amount,
                        a.status,a.destination,a.connection_id,a.provider_order,a.version
                    """,c);
                gateway.BindAccess(lease);
                lease.Parameters.AddWithValue("mode",gateway.Mode);
                List<(BillingScope,PaymentAttempt)> batch=[];
                await using(var r=await lease.ExecuteReaderAsync(ct))
                    while(await r.ReadAsync(ct))
                        batch.Add((new(r.GetGuid(0),r.GetGuid(1),r.GetGuid(4)),
                            new(r.GetGuid(2),r.GetGuid(3),r.GetGuid(4),r.GetGuid(5),r.GetString(6),r.GetInt64(7),
                                r.GetString(8),r.GetString(9),r.GetGuid(10),r.GetString(11),r.GetInt64(12))));
                await c.CloseAsync();
                try { await RecoverRefundAsync(gateway,ct); }
                catch(Exception) when(!ct.IsCancellationRequested){log.LogWarning("Refund verification deferred.");}
                foreach(var (s,item) in batch)
                {
                    try
                    {
                        if(await gateway.ReconcileAsync(s,item,ct))
                            await scope.ServiceProvider.GetRequiredService<Realtime.LiveTableNotifier>().BillingAfterCommitAsync(s.TenantId,s.OutletId);
                    }
                    catch(Exception) when(!ct.IsCancellationRequested){log.LogWarning("Payment reconciliation deferred for {Attempt}",item.Id);}
                }
            }
            catch(Exception) when(!ct.IsCancellationRequested){log.LogWarning("Payment recovery unavailable. Check payment storage.");}
        }
    }

    private static async Task RecoverRefundAsync(RazorpayClient gateway,CancellationToken ct)
    {
        await using var c=gateway.Database();
        await c.OpenAsync(ct);
        await using var claim=new NpgsqlCommand("""
            WITH candidate AS (
              SELECT r.correction_id,r.tenant_id,r.amount,r.reference,a.provider_payment,a.connection_id
              FROM public.restaurant_payment_refunds r JOIN public.restaurant_bill_payments p ON p.id=r.payment_id
              JOIN public.restaurant_payment_attempts a ON a.id=p.operation_id AND a.bill_id=p.bill_id
              JOIN public.payment_connections m ON m.id=a.connection_id AND m.tenant_id=r.tenant_id
              WHERE r.state='submitted' AND r.next_check<=now() AND r.created_at<now()-interval '1 minute' AND m.active AND m.mode=@mode AND m.auth_type=@auth AND (@auth='oauth' OR (m.tenant_id=@testTenant AND m.merchant=@fingerprint))
              ORDER BY r.next_check LIMIT 1 FOR UPDATE OF r SKIP LOCKED
            )
            UPDATE public.restaurant_payment_refunds r SET next_check=now()+interval '2 minutes'
            FROM candidate x WHERE r.correction_id=x.correction_id
            RETURNING x.correction_id,x.tenant_id,x.amount,x.reference,x.provider_payment,x.connection_id
            """,c);
        gateway.BindAccess(claim);
        claim.Parameters.AddWithValue("mode",gateway.Mode!);
        Guid id,tenant,connection;
        string? reference;
        string payment;
        long amount;
        await using(var r=await claim.ExecuteReaderAsync(ct))
        {
            if(!await r.ReadAsync(ct)) return;
            id=r.GetGuid(0);
            tenant=r.GetGuid(1);
            amount=r.GetInt64(2);
            reference=r.IsDBNull(3)?null:r.GetString(3);
            payment=r.GetString(4);
            connection=r.GetGuid(5);
        }
        await c.CloseAsync();
        var grant=await gateway.GrantAsync(tenant,connection,ct);
        var path="payments/"+Uri.EscapeDataString(payment)+"/refunds";
        var result=await gateway.ApiAsync(grant,path+(reference is null?"":"/"+Uri.EscapeDataString(reference)),null,ct);
        var matches=reference is null
            ? result.GetProperty("items").EnumerateArray().Where(x=>x.TryGetProperty("receipt",out var v) && v.GetString()==id.ToString("N")).ToArray()
            : new[]{result};
        if(matches.Length!=1) return;
        var refund=matches[0];
        if(refund.GetProperty("payment_id").GetString()!=payment || refund.GetProperty("amount").GetInt64()!=amount ||
            refund.GetProperty("currency").GetString()!="INR") return;
        var state=refund.GetProperty("status").GetString();
        if(state is not ("failed" or "processed")) return;
        await c.OpenAsync(ct);
        await using var update=new NpgsqlCommand("""
            UPDATE public.restaurant_payment_refunds SET state=@state,reference=@reference,
              processed_at=CASE WHEN @state='processed' THEN now() END
            WHERE correction_id=@id AND state='submitted'
            """,c);
        update.Parameters.AddWithValue("id",id);
        update.Parameters.AddWithValue("reference",refund.GetProperty("id").GetString()!);
        update.Parameters.AddWithValue("state",state=="processed"?"processed":"review");
        await update.ExecuteNonQueryAsync(ct);
    }
}
