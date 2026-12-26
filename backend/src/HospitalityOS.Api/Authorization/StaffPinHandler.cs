using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.AspNetCore.Authentication;
using Microsoft.Extensions.Options;
using Npgsql;

namespace HospitalityOS.Api.Authorization;

public sealed class StaffPinHandler(IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger,
    UrlEncoder encoder, IDbConnectionFactory db, IConfiguration configuration) : AuthenticationHandler<AuthenticationSchemeOptions>(options,logger,encoder)
{
    public static readonly object ScopeDenied = new();
    public const string NameKey = "StaffPin";
    public static byte[] Digest(string value) => SHA256.HashData(Encoding.UTF8.GetBytes(value));
    public static string Secret() => Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
    public const string Active = """
        JOIN public.tenant_members m ON m.id=p.member_id AND m.tenant_id=p.tenant_id
        JOIN public.tenants t ON t.id=p.tenant_id AND t.is_active
        WHERE m.is_active AND m.role IN ('waiter','cashier','manager','kitchen_staff','accountant')
        AND NOT EXISTS (SELECT FROM public.tenant_members other WHERE other.user_id=m.user_id AND other.id<>m.id)
        AND NOT EXISTS (SELECT FROM public.platform_admins a WHERE a.user_id=m.user_id)
        AND EXISTS (SELECT FROM public.staff_outlet_assignments x
          JOIN public.outlets o ON o.id=x.outlet_id AND o.tenant_id=x.tenant_id
          WHERE x.member_id=m.id AND x.tenant_id=m.tenant_id AND o.is_active)
        """;

    /// <summary>
    /// A person's own device, or a till that still exists, is switched on and belongs to an outlet they work at.
    /// Expects staff_device as s, staff_pin as p and the parameter @tills.
    /// </summary>
    public const string LiveDevice = """
        (s.till_id IS NULL OR (@tills AND EXISTS (SELECT FROM hospitality_private.till k
          JOIN public.staff_outlet_assignments here ON here.tenant_id=k.tenant_id AND here.outlet_id=k.outlet_id
          WHERE k.id=s.till_id AND k.tenant_id=p.tenant_id AND here.member_id=p.member_id)))
        """;

    public static string Bearer(HttpContext http)
    {
        var request=http.Request;
        if (!request.Headers.ContainsKey("Authorization") && request.Path=="/hubs/live-tables"
            && request.Query.TryGetValue("access_token",out var token) && token.Count==1)
            return "Bearer "+token[0];
        return request.Headers.Authorization.ToString();
    }

    protected override async Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        var header=Bearer(Context);
        if (!header.StartsWith("Bearer pin_",StringComparison.Ordinal) || header.Length!=75)
            return AuthenticateResult.NoResult();
        var ct=Context.RequestAborted;
        await using var c=await db.OpenConnectionAsync(ct);
        await using var cmd=new NpgsqlCommand($"""
            SELECT m.user_id,p.employee_id,p.tenant_id,s.expires_at,
                (@outlet='' OR EXISTS (SELECT FROM public.staff_outlet_assignments a
              JOIN public.outlets o ON o.id=a.outlet_id AND o.tenant_id=a.tenant_id
              WHERE a.member_id=m.id AND a.tenant_id=m.tenant_id AND o.is_active AND a.outlet_id::text=@outlet)
              -- A till works for its own outlet only.
              AND NOT EXISTS (SELECT FROM hospitality_private.till k WHERE k.id=s.till_id AND k.outlet_id::text<>@outlet)) AS outlet_allowed
            FROM hospitality_private.staff_device s JOIN hospitality_private.staff_pin p ON p.member_id=s.member_id
            {Active} AND NOT p.temporary AND s.session_hash=@hash AND s.expires_at>now() AND {LiveDevice}
            """,c);
        cmd.Parameters.AddWithValue("hash",Digest(header[7..]));
        cmd.Parameters.AddWithValue("tills",configuration.GetValue("SharedTill:Enabled",true));
        cmd.Parameters.AddWithValue("outlet",Request.Headers["X-Outlet-Id"].ToString().ToLowerInvariant());
        await using var r=await cmd.ExecuteReaderAsync(ct);
        if (!await r.ReadAsync(ct)) return AuthenticateResult.Fail("Staff session unavailable");
        var tenant=Request.Headers["X-Tenant-Id"].ToString();
        if (!r.GetBoolean(4) || (tenant.Length>0 && tenant!=r.GetGuid(2).ToString()))
        {
            Context.Items[ScopeDenied]=true;
            return AuthenticateResult.Fail("Unassigned restaurant or outlet");
        }
        var identity=new ClaimsIdentity(new[]{new Claim("sub",r.GetGuid(0).ToString()),
            new Claim("email",r.GetString(1)),new Claim("role","authenticated"),
            new Claim("pin_session",Convert.ToHexString(Digest(header[7..])))},NameKey);
        return AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(identity),
            new AuthenticationProperties {ExpiresUtc=new DateTimeOffset(r.GetDateTime(3))},NameKey));
    }
}
