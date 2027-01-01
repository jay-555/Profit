using Microsoft.AspNetCore.DataProtection;
using System.Text.Json;
using System.Security.Cryptography;
using System.Text;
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

public sealed record CheckoutReturn(string OrderId,string? PaymentId=null,string? Signature=null);
public sealed record MerchantGrant(string Access,string Refresh,string Public,string Merchant,DateTimeOffset Expires);

public sealed class RazorpayClient(IConfiguration config,IHttpClientFactory clients,IDataProtectionProvider keys,BillingRepository repo,RazorpayAccess access) : IPaymentGateway
{
    public string Provider => "razorpay";
    private readonly IDataProtector protector=keys.CreateProtector("HospitalityOS.Razorpay.v1");
    public RazorpayAccess Access => access;
    public string? Mode => access.Mode;
    internal void BindAccess(NpgsqlCommand cmd)
    {
        cmd.Parameters.AddWithValue("auth",access.AuthType);
        cmd.Parameters.AddWithValue("fingerprint",access.Fingerprint ?? "");
        cmd.Parameters.AddWithValue("testTenant",access.TestTenant ?? Guid.Empty);
    }
    internal NpgsqlConnection Database()=>new(config.GetConnectionString("DefaultConnection"));

    public async Task<bool> ConnectedAsync(Guid tenant,CancellationToken ct)
    {
        if(!access.Allows(tenant)) return false;
        await using var c=Database();
        await c.OpenAsync(ct);
        await using var cmd=new NpgsqlCommand("SELECT 1 FROM public.payment_connections WHERE tenant_id=@t AND mode=@m AND active AND auth_type=@auth AND (@auth='oauth' OR merchant=@fingerprint)",c);
        BindAccess(cmd);
        cmd.Parameters.AddWithValue("t",tenant);
        cmd.Parameters.AddWithValue("m",Mode!);
        return await cmd.ExecuteScalarAsync(ct) is not null;
    }

    public async Task<MerchantGrant> ExchangeAsync(string value,bool refresh,CancellationToken ct)
    {
        if(access.Direct || Mode is null) throw new InvalidOperationException("OAuth is disabled.");
        var body=new Dictionary<string,string> {
            ["client_id"]=config["Razorpay:ClientId"]!, ["client_secret"]=config["Razorpay:ClientSecret"]!,
            ["grant_type"]=refresh?"refresh_token":"authorization_code", ["mode"]=Mode!,
            [refresh?"refresh_token":"code"]=value
        };
        if(!refresh) body["redirect_uri"]=config["Razorpay:RedirectUri"]!;
        using var response=await clients.CreateClient("Razorpay").PostAsJsonAsync("https://auth.razorpay.com/token",body,ct);
        response.EnsureSuccessStatusCode();
        var json=await response.Content.ReadFromJsonAsync<JsonElement>(ct);
        string Field(string key)=>json.GetProperty(key).GetString() is {Length:>0} v?v:throw new InvalidDataException();
        var token=Field("public_token");
        if(!token.StartsWith("rzp_"+Mode+"_",StringComparison.Ordinal)) throw new InvalidDataException();
        return new(Field("access_token"),Field("refresh_token"),token,Field("razorpay_account_id"),
            DateTimeOffset.UtcNow.AddSeconds(json.GetProperty("expires_in").GetInt32()));
    }

    internal string Protect(Guid tenant,MerchantGrant grant)=>protector.CreateProtector($"{tenant}:{Mode}:{grant.Merchant}")
        .Protect(JsonSerializer.Serialize(grant));

    internal async Task<MerchantGrant> GrantAsync(Guid tenant,Guid connection,CancellationToken ct)
    {
        await using var c=Database();
        await c.OpenAsync(ct);
        await using var cmd=new NpgsqlCommand("""
            SELECT credentials,merchant FROM public.payment_connections
            WHERE tenant_id=@t AND id=@id AND mode=@m AND active AND auth_type=@auth
            """,c);
        cmd.Parameters.AddWithValue("t",tenant);
        cmd.Parameters.AddWithValue("id",connection);
        cmd.Parameters.AddWithValue("m",Mode??throw new InvalidOperationException());
        if (!access.Allows(tenant)) throw new InvalidOperationException("Merchant unavailable.");
        BindAccess(cmd);
        MerchantGrant grant;
        string encrypted;
        await using(var r=await cmd.ExecuteReaderAsync(ct))
        {
            if(!await r.ReadAsync(ct)) throw new InvalidOperationException();
            if(access.Direct)
            {
                if(r.GetString(1)!=access.Fingerprint) throw new InvalidOperationException("Test key changed.");
                return TestGrant();
            }
            encrypted=r.GetString(0);
            grant=JsonSerializer.Deserialize<MerchantGrant>(protector.CreateProtector($"{tenant}:{Mode}:{r.GetString(1)}")
                .Unprotect(encrypted))!;
        }
        if(grant.Expires>DateTimeOffset.UtcNow.AddMinutes(10)) return grant;
        cmd.Parameters.AddWithValue("old",encrypted);
        cmd.CommandText="""
            UPDATE public.payment_connections SET refresh_until=now()+interval '60 seconds'
            WHERE id=@id AND active AND credentials=@old AND (refresh_until IS NULL OR refresh_until<now())
            """;
        if(await cmd.ExecuteNonQueryAsync(ct)!=1) throw new InvalidOperationException();
        var next=await ExchangeAsync(grant.Refresh,true,ct);
        if(next.Merchant!=grant.Merchant) throw new InvalidDataException();
        cmd.CommandText="""
            UPDATE public.payment_connections SET credentials=@new,expires_at=@expires,refresh_until=NULL
            WHERE id=@id AND active AND credentials=@old
            """;
        cmd.Parameters.AddWithValue("new",Protect(tenant,next));
        cmd.Parameters.AddWithValue("expires",next.Expires);
        if(await cmd.ExecuteNonQueryAsync(CancellationToken.None)!=1) throw new InvalidOperationException();
        return next;
    }

    private MerchantGrant TestGrant() => new("","",access.PublicKey!,access.Fingerprint!,DateTimeOffset.MaxValue);

    public async Task<bool> VerifyTestAccountAsync(Guid tenant,CancellationToken ct)
    {
        if(!access.Direct || !access.Allows(tenant)) return false;
        var result=await ApiAsync(TestGrant(),"orders?count=1",null,ct);
        return result.TryGetProperty("items",out var items) && items.ValueKind==JsonValueKind.Array;
    }

    internal async Task<JsonElement> ApiAsync(MerchantGrant grant,string path,object? body,CancellationToken ct)
    {
        using var request=new HttpRequestMessage(body is null?HttpMethod.Get:HttpMethod.Post,"https://api.razorpay.com/v1/"+path);
        request.Headers.Authorization=access.Authorization(grant);
        if(body is not null) request.Content=JsonContent.Create(body);
        using var response=await clients.CreateClient("Razorpay").SendAsync(request,ct);
        response.EnsureSuccessStatusCode();
        return await response.Content.ReadFromJsonAsync<JsonElement>(ct);
    }

    public async Task<object?> OpenAsync(PaymentAttempt item,BillingScope scope,bool create,CancellationToken ct,string? phone=null)
    {
        if(item.ConnectionId is not Guid connection || item.Status is not ("creating" or "pending")) return null;
        var grant=await GrantAsync(scope.TenantId,connection,ct);
        var order=item.ProviderOrder;
        if(create)
        {
            var json=await ApiAsync(grant,"orders",new { amount=item.AmountMinor,currency="INR",receipt=item.Id.ToString("N") },ct);
            order=json.GetProperty("id").GetString();
            if(order is null || json.GetProperty("amount").GetInt64()!=item.AmountMinor ||
                json.GetProperty("currency").GetString()!="INR") return null;
            await using var c=Database();
            await c.OpenAsync(ct);
            await using var cmd=new NpgsqlCommand("""
                UPDATE public.restaurant_payment_attempts SET provider_order=@order,status='pending'
                WHERE id=@id AND connection_id=@connection AND status='creating'
                """,c);
            cmd.Parameters.AddWithValue("connection",connection);
            cmd.Parameters.AddWithValue("id",item.Id);
            cmd.Parameters.AddWithValue("order",order);
            if(await cmd.ExecuteNonQueryAsync(ct)!=1) return null;
        }
        return order is null?null:new {item.Id,item.AmountMinor,provider=Provider,orderId=order,key=grant.Public};
    }

    public async Task<RefundResult> RefundAsync(GatewayRefund refund, CancellationToken ct)
    {
        var grant=await GrantAsync(refund.Tenant,refund.Connection,ct);
        var response=await ApiAsync(grant,"payments/"+Uri.EscapeDataString(refund.Payment)+"/refund",
            new {amount=refund.Amount,receipt=refund.Id.ToString("N")},ct);
        if(response.GetProperty("payment_id").GetString()!=refund.Payment ||
           response.GetProperty("amount").GetInt64()!=refund.Amount) return new("review",null);
        return new(response.GetProperty("status").GetString()=="processed"?"processed":"submitted",
            response.GetProperty("id").GetString());
    }

    public static bool Signed(byte[] body,string? signature,string? secret)
    {
        if(signature is not {Length:64} || string.IsNullOrWhiteSpace(secret)) return false;
        try
        {
            var expected=HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret),body);
            return CryptographicOperations.FixedTimeEquals(expected,Convert.FromHexString(signature));
        }
        catch(FormatException){return false;}
    }

    public bool ValidReturn(PaymentAttempt item,CheckoutReturn input) =>
        item.ProviderOrder is not null && input.OrderId==item.ProviderOrder &&
        input.PaymentId is {Length:>0} && input.Signature is {Length:>0} &&
        access.ValidSignature(item.ProviderOrder,input.PaymentId,input.Signature);

    public async Task<bool> ReconcileAsync(BillingScope scope,PaymentAttempt item,CancellationToken ct)
    {
        if(item.ConnectionId is not Guid connection || item.ProviderOrder is null) return false;
        var grant=await GrantAsync(scope.TenantId,connection,ct);
        var result=await ApiAsync(grant,"orders/"+Uri.EscapeDataString(item.ProviderOrder)+"/payments",null,ct);
        foreach(var p in result.GetProperty("items").EnumerateArray())
        {
            if(p.GetProperty("order_id").GetString()!=item.ProviderOrder || p.GetProperty("status").GetString()!="captured"
                || !p.GetProperty("captured").GetBoolean() || p.GetProperty("amount").GetInt64()!=item.AmountMinor
                || p.GetProperty("currency").GetString()!="INR" || p.GetProperty("amount_refunded").GetInt64()!=0) continue;
            var method=p.GetProperty("method").GetString() switch {
                "upi"=>PaymentMethod.Upi,"card"=>PaymentMethod.Card,"netbanking"=>PaymentMethod.NetBanking,
                "wallet"=>PaymentMethod.Wallet,_=>PaymentMethod.OtherGateway
            };
            var posted=await repo.ApplyCaptureAsync(scope with { ActorId=item.Actor },item,p.GetProperty("id").GetString()!,method,ct);
            return posted.Outcome is BillingOutcome.Created or BillingOutcome.Success;
        }
        return false;
    }
}

public sealed record OAuthReturn(Guid State,string Code);

[ApiController,Authorize(Policy=PolicyNames.RequireTenant),RequirePermission(Permissions.TenantManage)]
[Route("api/tenants/current/payment-connections/razorpay")]
public sealed class MerchantController(RazorpayClient gateway,ITenantContext tenant,ICurrentUserService user,IConfiguration config):ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> Status(CancellationToken ct)
    {
        if(tenant.TenantId is not Guid t) return Forbid();
        return Ok(new {mode=gateway.Access.Allows(t)?gateway.Mode:null,
            direct=gateway.Access.Direct,connected=await gateway.ConnectedAsync(t,ct)});
    }

    [HttpPost("connect")]
    public async Task<IActionResult> Connect(CancellationToken ct)
    {
        if(tenant.TenantId is not Guid t || user.UserId is not Guid u) return Forbid();
        if(gateway.Mode is null) return StatusCode(503);
        if(gateway.Access.Direct) return await ConnectTest(t,u,ct);
        var state=Guid.NewGuid();
        await using var c=gateway.Database();
        await c.OpenAsync(ct);
        await using var cmd=new NpgsqlCommand("INSERT INTO public.payment_oauth_state(nonce,tenant_id,actor,mode) VALUES(@n,@t,@u,@m)",c);
        cmd.Parameters.AddWithValue("t",t);
        cmd.Parameters.AddWithValue("u",u);
        cmd.Parameters.AddWithValue("m",gateway.Mode);
        cmd.Parameters.AddWithValue("n",state);
        await cmd.ExecuteNonQueryAsync(ct);
        var url="https://auth.razorpay.com/authorize?response_type=code&scope=read_write&state="+state
            +"&client_id="+Uri.EscapeDataString(config["Razorpay:ClientId"]!)
            +"&redirect_uri="+Uri.EscapeDataString(config["Razorpay:RedirectUri"]!);
        return Ok(new {url});
    }

    private async Task<IActionResult> ConnectTest(Guid tenantId,Guid actor,CancellationToken ct)
    {
        if(!gateway.Access.Allows(tenantId)) return Forbid();
        try
        {
            if(!await gateway.VerifyTestAccountAsync(tenantId,ct))
                return Problem(statusCode:400,detail:"Razorpay did not confirm the test account.");
        }
        catch(HttpRequestException e) when(e.StatusCode is System.Net.HttpStatusCode.Unauthorized or System.Net.HttpStatusCode.Forbidden)
        {
            return Problem(statusCode:400,detail:"Razorpay rejected the test keys. Check the Key ID and Key Secret in backend settings.");
        }
        catch(Exception e) when(e is HttpRequestException or TaskCanceledException or JsonException)
        {
            return Problem(statusCode:503,detail:"Could not reach Razorpay. Try again when the connection is available.");
        }
        await using var c=gateway.Database();
        await c.OpenAsync(ct);
        await using var tx=await c.BeginNamedTransactionAsync(ct);
        await using var cmd=new NpgsqlCommand("""
            INSERT INTO public.payment_connections AS p(id,tenant_id,mode,merchant,auth_type,connected_by)
            VALUES(@id,@tenant,'test',@fingerprint,'api_key',@actor)
            ON CONFLICT(mode,merchant) DO UPDATE SET active=true,connected_by=@actor
              WHERE p.tenant_id=@tenant AND p.auth_type='api_key'
            """,c,tx);
        cmd.Parameters.AddWithValue("id",Guid.NewGuid());
        cmd.Parameters.AddWithValue("tenant",tenantId);
        cmd.Parameters.AddWithValue("actor",actor);
        gateway.BindAccess(cmd);
        try
        {
            if(await cmd.ExecuteNonQueryAsync(ct)==1)
            {
                await tx.CommitAsync(ct);
                return Ok(new {connected=true});
            }
        }
        catch(PostgresException e) when(e.SqlState=="23505")
        {
            return Problem(statusCode:409,detail:"Disconnect the current test merchant before changing accounts.");
        }
        return Problem(statusCode:409,detail:"These test keys are already assigned to another tenant.");
    }

    [HttpPost("callback")]
    public async Task<IActionResult> Callback(OAuthReturn input,CancellationToken ct)
    {
        if(tenant.TenantId is not Guid t || user.UserId is not Guid u || gateway.Access.Direct || gateway.Mode is null) return Forbid();
        await using var c=gateway.Database();
        await c.OpenAsync(ct);
        await using var cmd=new NpgsqlCommand("""
            DELETE FROM public.payment_oauth_state WHERE nonce=@n AND tenant_id=@t AND actor=@u AND mode=@m AND expires_at>now()
            """,c);
        cmd.Parameters.AddWithValue("t",t);
        cmd.Parameters.AddWithValue("u",u);
        cmd.Parameters.AddWithValue("m",gateway.Mode);
        cmd.Parameters.AddWithValue("n",input.State);
        if(await cmd.ExecuteNonQueryAsync(ct)!=1) return BadRequest();
        var grant=await gateway.ExchangeAsync(input.Code,false,ct);
        cmd.CommandText="""
            INSERT INTO public.payment_connections AS p(id,tenant_id,mode,merchant,credentials,expires_at,connected_by)
            VALUES(@id,@t,@m,@merchant,@credentials,@expires,@u)
            ON CONFLICT(mode,merchant) DO UPDATE SET credentials=excluded.credentials,expires_at=excluded.expires_at,
                connected_by=@u,active=true,refresh_until=NULL WHERE p.tenant_id=@t AND p.auth_type='oauth'
            """;
        cmd.Parameters.AddWithValue("id",Guid.NewGuid());
        cmd.Parameters.AddWithValue("merchant",grant.Merchant);
        cmd.Parameters.AddWithValue("credentials",gateway.Protect(t,grant));
        cmd.Parameters.AddWithValue("expires",grant.Expires);
        await using var tx=await c.BeginNamedTransactionAsync(ct);
        cmd.Transaction=tx;
        try
        {
            if(await cmd.ExecuteNonQueryAsync(ct)!=1) return Conflict();
            await tx.CommitAsync(ct);
            return Ok();
        }
        catch(PostgresException e) when(e.SqlState=="23505"){return Conflict();}
    }

    [HttpPost("disconnect")]
    public async Task<IActionResult> Disconnect(CancellationToken ct)
    {
        if(tenant.TenantId is not Guid t || !gateway.Access.Allows(t)) return Forbid();
        await using var c=gateway.Database();
        await c.OpenAsync(ct);
        await using var tx=await c.BeginNamedTransactionAsync(ct);
        await using var cmd=new NpgsqlCommand("""
            UPDATE public.payment_connections p SET active=false,credentials=CASE WHEN auth_type='oauth' THEN '' END
            WHERE tenant_id=@t AND mode=@mode AND active AND auth_type=@auth
              AND (@auth='oauth' OR merchant=@fingerprint) AND NOT EXISTS
              (SELECT 1 FROM public.restaurant_payment_attempts WHERE connection_id=p.id AND status IN ('creating','pending','review'))
            """,c,tx);
        cmd.Parameters.AddWithValue("t",t);
        gateway.BindAccess(cmd);
        cmd.Parameters.AddWithValue("mode",gateway.Mode!);
        if(await cmd.ExecuteNonQueryAsync(ct)!=1) return Conflict();
        await tx.CommitAsync(ct);
        return Ok();
    }
}
