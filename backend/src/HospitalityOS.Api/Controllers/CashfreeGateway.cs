using System.Net.Http.Headers;
using System.Text.Json;
using HospitalityOS.Application.Billing;
using HospitalityOS.Infrastructure.Options;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.Extensions.Options;
using Npgsql;

namespace HospitalityOS.Api.Controllers;

public sealed class CashfreeGateway(IOptions<CashfreePartnerOptions> options, IHostEnvironment environment,
    IConfiguration config, IHttpClientFactory clients, ICashfreeOnboardingRepository merchants,
    ICashfreeOAuthRepository oauth, ICashfreeGrantProtector protector, BillingRepository repo) : IPaymentGateway
{
    public string Provider => "cashfree";
    public bool Enabled => environment.IsDevelopment() && options.Value.IsConfigured;
    internal NpgsqlConnection Database() => new(config.GetConnectionString("DefaultConnection"));

    public async Task<bool> StorageReadyAsync(CancellationToken ct)
    {
        if (!Enabled) return false;
        await using var db = Database();
        await db.OpenAsync(ct);
        await using var check = new NpgsqlCommand("""
            SELECT EXISTS (SELECT FROM pg_constraint WHERE conrelid=to_regclass('public.payment_connections')
              AND conname='payment_connection_auth_check' AND pg_get_constraintdef(oid) LIKE '%cashfree_partner%')
            """, db);
        return await check.ExecuteScalarAsync(ct) is true;
    }

    public async Task<CashfreeBinding?> BindingAsync(Guid tenant, CancellationToken ct, bool allowNew=false)
    {
        if (!Enabled) return null;
        var pinned=await OriginalAsync(tenant,null,ct);
        if (pinned is null && !allowNew) return null;
        // Never switch an established merchant when a second authorisation method appears.
        if (pinned is null or { Auth: "cashfree_partner" })
        {
            try
            {
                var merchant=await merchants.GetAsync(tenant,"sandbox",ct);
                if (merchant is { OnboardingStatus:"active" })
                    return pinned is null || pinned.Merchant==merchant.MerchantId
                        ? new(merchant.MerchantId,"cashfree_partner") : null;
            }
            catch (PostgresException e) when (e.SqlState==PostgresErrorCodes.UndefinedTable) { /* OAuth-only install. */ }
            if (pinned is not null) return null;
        }
        if (!options.Value.IsOAuthConfigured) return null;
        try
        {
            var linked=await oauth.GetActiveAsync(tenant,"sandbox",ct);
            if (linked is null || linked.ExpiresAt<=DateTimeOffset.UtcNow ||
                (pinned is not null && pinned.Merchant!=linked.MerchantId)) return null;
            return new(linked.MerchantId,"cashfree_oauth");
        }
        catch (PostgresException e) when (e.SqlState==PostgresErrorCodes.UndefinedTable) { return null; }
    }

    public async Task<bool> ConnectedAsync(Guid tenant, CancellationToken ct) =>
        await BindingAsync(tenant,ct) is not null;

    internal async Task<CashfreeBinding?> OriginalAsync(Guid tenant, Guid? connection, CancellationToken ct)
    {
        if (!Enabled) return null;
        await using var db=Database();
        await db.OpenAsync(ct);
        await using var cmd=new NpgsqlCommand("""
            SELECT merchant,auth_type FROM public.payment_connections
            WHERE (@id IS NULL OR id=@id) AND tenant_id=@tenant AND mode='cashfree_sandbox' AND active
            """,db);
        cmd.Parameters.AddWithValue("id",NpgsqlTypes.NpgsqlDbType.Uuid,(object?)connection??DBNull.Value);
        cmd.Parameters.AddWithValue("tenant",tenant);
        await using var r=await cmd.ExecuteReaderAsync(ct);
        return await r.ReadAsync(ct) ? new(r.GetString(0),r.GetString(1)) : null;
    }

    public static HttpRequestMessage Request(CashfreeBinding binding,string credential,string path,
        object? body=null,Guid? operation=null)
    {
        if (string.IsNullOrWhiteSpace(credential) || string.IsNullOrWhiteSpace(binding.Merchant) ||
            (path!="orders" && !path.StartsWith("orders/",StringComparison.Ordinal)))
            throw new InvalidOperationException("Invalid Cashfree request.");
        var request=new HttpRequestMessage(body is null ? HttpMethod.Get : HttpMethod.Post,
            new Uri("https://sandbox.cashfree.com/pg/"+path));
        request.Headers.Add("x-api-version","2025-01-01");
        if (binding.Auth=="cashfree_partner")
        {
            request.Headers.Add("x-partner-apikey",credential.Trim());
            request.Headers.Add("x-partner-merchantid",binding.Merchant);
        }
        else if(binding.Auth=="cashfree_oauth")
            request.Headers.Authorization=new AuthenticationHeaderValue("Bearer",credential);
        else throw new InvalidOperationException("Invalid Cashfree connection.");
        if(body is not null)
        {
            request.Headers.Add("x-idempotency-key",operation!.Value.ToString("D"));
            request.Content=JsonContent.Create(body);
        }
        return request;
    }

    private async Task<JsonElement> SendAsync(Guid tenant, Guid connection, string path, CancellationToken ct,
        object? body = null, Guid? operation = null)
    {
        var binding = await OriginalAsync(tenant,connection,ct)
            ?? throw new InvalidOperationException("Cashfree merchant is unavailable.");
        string credential;
        if (binding.Auth == "cashfree_partner")
        {
            var merchant = await merchants.GetAsync(tenant,"sandbox",ct);
            if (merchant?.MerchantId != binding.Merchant || merchant.OnboardingStatus != "active")
                throw new InvalidOperationException("Original partner merchant unavailable.");
            credential=options.Value.PartnerApiKey;
        }
        else if (binding.Auth == "cashfree_oauth")
        {
            var link = await oauth.GetActiveAsync(tenant,"sandbox",ct);
            if (link?.MerchantId != binding.Merchant || link.ExpiresAt <= DateTimeOffset.UtcNow)
                throw new InvalidOperationException("Reconnect the original Cashfree merchant.");
            var grant = protector.Unprotect(tenant,"sandbox",binding.Merchant,link.EncryptedGrant);
            credential=grant.AccessToken;
        }
        else throw new InvalidOperationException("Invalid Cashfree connection.");
        using var request=Request(binding,credential,path,body,operation);
        using var response = await clients.CreateClient("CashfreePayments").SendAsync(request,ct);
        response.EnsureSuccessStatusCode();
        return await response.Content.ReadFromJsonAsync<JsonElement>(ct);
    }

    public static string OrderId(Guid id) => $"bd_{id:N}";
    public static bool MatchesOrder(JsonElement order, PaymentAttempt item) =>
        order.GetProperty("order_id").GetString() == OrderId(item.Id) &&
        order.GetProperty("order_currency").GetString() == "INR" &&
        order.GetProperty("order_amount").GetDecimal() == item.AmountMinor / 100m;

    public async Task<object?> OpenAsync(PaymentAttempt item, BillingScope scope, bool create, CancellationToken ct, string? phone = null)
    {
        if (item.ConnectionId is not Guid connection || item.Status is not ("creating" or "pending")) return null;
        var orderId = OrderId(item.Id);
        if (item.ProviderOrder is not null && item.ProviderOrder != orderId) return null;
        var order = create
            ? await SendAsync(scope.TenantId,connection,"orders",ct,new {
                order_id=orderId, order_currency="INR", order_amount=item.AmountMinor/100m,
                customer_details=new {customer_id=item.Id.ToString("N"),customer_phone=phone}
              },item.Id)
            : await SendAsync(scope.TenantId,connection,"orders/"+orderId,ct);
        if (!MatchesOrder(order,item)) return null;
        if (item.Status == "creating" && !await BindOrderAsync(scope,item,ct)) return null;
        if (order.GetProperty("order_status").GetString() != "ACTIVE")
        {
            await ReconcileAsync(scope,item with {ProviderOrder=orderId,Status="pending"},ct);
            return null;
        }
        var session = order.GetProperty("payment_session_id").GetString();
        return string.IsNullOrWhiteSpace(session) ? null : new {
            item.Id,item.AmountMinor,orderId,provider=Provider,paymentSessionId=session
        };
    }

    internal async Task<bool> BindOrderAsync(BillingScope scope,PaymentAttempt item,CancellationToken ct)
    {
        await using var db = Database();
        await db.OpenAsync(ct);
        await using var cmd = new NpgsqlCommand("""
            UPDATE public.restaurant_payment_attempts SET status='pending',provider_order=@order,next_check=now()
            WHERE id=@id AND tenant_id=@tenant AND outlet_id=@outlet AND connection_id=@connection
              AND status='creating' AND provider_order IS NULL
            """,db);
        cmd.Parameters.AddWithValue("id",item.Id);
        cmd.Parameters.AddWithValue("tenant",scope.TenantId);
        cmd.Parameters.AddWithValue("outlet",scope.OutletId);
        cmd.Parameters.AddWithValue("connection",item.ConnectionId!.Value);
        cmd.Parameters.AddWithValue("order",OrderId(item.Id));
        return await cmd.ExecuteNonQueryAsync(ct)==1;
    }

    // Browser completion only requests verification. The payment proof comes from the PG API.
    public bool ValidReturn(PaymentAttempt item, CheckoutReturn input) =>
        item.ProviderOrder == OrderId(item.Id) && input.OrderId == item.ProviderOrder;

    public static bool ValidCapture(JsonElement p, PaymentAttempt item) =>
        p.GetProperty("order_id").GetString() == OrderId(item.Id) &&
        p.GetProperty("payment_status").GetString() == "SUCCESS" && p.GetProperty("is_captured").GetBoolean() &&
        p.GetProperty("payment_currency").GetString() == "INR" &&
        p.GetProperty("payment_amount").GetDecimal() == item.AmountMinor / 100m &&
        !string.IsNullOrWhiteSpace(p.GetProperty("cf_payment_id").ToString());

    public async Task<bool> ReconcileAsync(BillingScope scope, PaymentAttempt item, CancellationToken ct)
    {
        if (item.ConnectionId is not Guid connection) return false;
        var path = "orders/"+OrderId(item.Id);
        var order = await SendAsync(scope.TenantId,connection,path,ct);
        if (!MatchesOrder(order,item)) return false;
        if (item.Status=="creating" && !await BindOrderAsync(scope,item,ct)) return false;
        if (item.Status=="pending" && item.ProviderOrder!=OrderId(item.Id)) return false;
        var status = order.GetProperty("order_status").GetString();
        if (status == "ACTIVE") return item.Status=="creating";
        var payments = await SendAsync(scope.TenantId,connection,path+"/payments",ct);
        if (status is "EXPIRED" or "TERMINATED")
        {
            if (payments.EnumerateArray().Any(p=>p.GetProperty("payment_status").GetString() is not
                ("FAILED" or "CANCELLED" or "USER_DROPPED" or "VOID"))) return false;
            await using var db = Database();
            await db.OpenAsync(ct);
            await using var cmd = new NpgsqlCommand("""
                UPDATE public.restaurant_payment_attempts SET status='rejected',resolved_at=now(),reference=@state
                WHERE id=@id AND connection_id=@connection AND status='pending' AND provider_order=@order
                """,db);
            cmd.Parameters.AddWithValue("id",item.Id);
            cmd.Parameters.AddWithValue("connection",connection);
            cmd.Parameters.AddWithValue("order",OrderId(item.Id));
            cmd.Parameters.AddWithValue("state",status);
            return await cmd.ExecuteNonQueryAsync(ct)==1;
        }
        if (status!="PAID") return false;
        var matches = payments.EnumerateArray().Where(p=>ValidCapture(p,item)).ToArray();
        if (matches.Length!=1) return false;
        var payment=matches[0];
        var method=payment.GetProperty("payment_group").GetString() switch {
            "upi"=>PaymentMethod.Upi, "credit_card" or "debit_card" or "card"=>PaymentMethod.Card,
            "net_banking" or "netbanking"=>PaymentMethod.NetBanking,"wallet" or "app"=>PaymentMethod.Wallet,
            _=>PaymentMethod.OtherGateway
        };
        var result=await repo.ApplyCaptureAsync(scope with {ActorId=item.Actor},item,payment.GetProperty("cf_payment_id").ToString(),method,ct);
        return result.Outcome is BillingOutcome.Created or BillingOutcome.Success;
    }

    public Task<RefundResult> RefundAsync(GatewayRefund refund,CancellationToken ct) => RefundAsync(refund,true,ct);

    internal async Task<RefundResult> RefundAsync(GatewayRefund refund,bool submit,CancellationToken ct)
    {
        var id = refund.Id.ToString("N");
        var path = "orders/"+Uri.EscapeDataString(refund.Order)+"/refunds";
        var response = submit
            ? await SendAsync(refund.Tenant,refund.Connection,path,ct,new {refund_amount=refund.Amount/100m,refund_id=id,refund_note="BhookDesk sandbox refund"},refund.Id)
            : await SendAsync(refund.Tenant,refund.Connection,path+"/"+id,ct);
        return VerifyRefund(response,refund);
    }

    public static RefundResult VerifyRefund(JsonElement response,GatewayRefund refund)
    {
        if (response.ValueKind == JsonValueKind.Array && response.GetArrayLength()==1) response=response[0];
        if (response.ValueKind != JsonValueKind.Object || response.GetProperty("order_id").GetString()!=refund.Order ||
            response.GetProperty("refund_id").GetString()!=refund.Id.ToString("N") ||
            response.GetProperty("cf_payment_id").ToString()!=refund.Payment ||
            response.GetProperty("refund_currency").GetString()!="INR" ||
            response.GetProperty("refund_amount").GetDecimal()!=refund.Amount/100m) return new("review",null);
        var state = response.GetProperty("refund_status").GetString() switch {
            "SUCCESS"=>"processed", "FAILED" or "CANCELLED"=>"review", _=>"submitted"
        };
        return new(state,response.GetProperty("cf_refund_id").ToString());
    }
}
