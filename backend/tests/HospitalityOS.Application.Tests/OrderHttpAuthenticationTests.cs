using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Net.Http.Headers;
using System.Security.Claims;
using System.Text;
using System.Reflection;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Abstractions.Menu;
using HospitalityOS.Application.DTOs.Tenants;
using HospitalityOS.Application.DTOs.Menu;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.AspNetCore.TestHost;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Microsoft.IdentityModel.Tokens;
using Xunit;

namespace HospitalityOS.Application.Tests;

public sealed class OrderHttpAuthenticationTests
{
    private const string Issuer = "https://fixture.invalid/auth/v1";
    private const string Secret = "fixture-only-signing-key-never-use-in-production-123456789";
    private const string Route = "/api/tenants/current/orders";

    private sealed class Factory(string membershipRole = "owner") : WebApplicationFactory<Program>
    {
        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            builder.ConfigureTestServices(services =>
            {
                services.RemoveAll<ITenantMembershipService>();
                services.AddSingleton(Stub<ITenantMembershipService>((method, args) =>
                {
                    if (method.Name != "GetMembershipAsync") throw new InvalidOperationException(method.Name);
                    var allowed = (Guid)args![0]! == Actor && (Guid)args[1]! == Tenant && membershipRole != "inactive";
                    return Task.FromResult<UserTenantDto?>(allowed ? new(Tenant, "Fixture", "fixture", membershipRole) : null);
                }));
                services.RemoveAll<IMenuService>();
                services.AddSingleton(Stub<IMenuService>((method, args) =>
                {
                    if (method.Name != "GetOutletsAsync" || (Guid)args![0]! != Tenant)
                        throw new InvalidOperationException(method.Name);
                    var now = DateTimeOffset.UtcNow;
                    return Task.FromResult<IReadOnlyList<OutletDto>>(new OutletDto[]
                    {
                        new(Outlet, Tenant, "Active", null, true, now, now),
                        new(InactiveOutlet, Tenant, "Inactive", null, false, now, now),
                        new(ForeignOutlet, ForeignTenant, "Foreign", null, true, now, now)
                    });
                }));
            });
            builder.UseEnvironment("Testing");
            // Host settings are available during minimal-host bootstrap, before AddInfrastructure.
            builder.UseSetting("Supabase:Url", "https://fixture.invalid");
            builder.UseSetting("Supabase:Audience", "authenticated");
            builder.UseSetting("Supabase:JwtSecret", Secret);
            builder.UseSetting("Database:AutoMigrate", "false");
            builder.UseSetting("ConnectionStrings:DefaultConnection", "Host=127.0.0.1;Port=1;Database=fixture;Username=fixture;Password=fixture;Timeout=1");
            builder.UseSetting("Orders:Enabled", "false");
            builder.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(
                new Dictionary<string, string?>
                {
                    ["Supabase:Url"] = "https://fixture.invalid",
                    ["Supabase:Audience"] = "authenticated",
                    ["Supabase:JwtSecret"] = Secret,
                    ["Database:AutoMigrate"] = "false",
                    ["ConnectionStrings:DefaultConnection"] = "Host=127.0.0.1;Port=1;Database=fixture;Username=fixture;Password=fixture;Timeout=1",
                    ["Orders:Enabled"] = "false"
                }));
        }
    }

    [Theory]
    [InlineData("anonymous", 401)]
    [InlineData("malformed", 401)]
    [InlineData("wrong-signature", 401)]
    [InlineData("wrong-issuer", 401)]
    [InlineData("wrong-audience", 401)]
    [InlineData("expired", 401)]
    [InlineData("valid-invalid-tenant", 400)]
    public async Task OrdersAndLiveDiningRejectInvalidRequests(string scenario, int expected)
    {
        using var factory = new Factory();
        using var client = factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            BaseAddress = new Uri("https://localhost"),
            AllowAutoRedirect = false
        });
        foreach (var route in new[] { Route, "/api/tenants/current/live-tables" })
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, route);
            if (scenario != "anonymous")
                request.Headers.Authorization = new AuthenticationHeaderValue("Bearer",
                    scenario == "malformed" ? "not-a-jwt" : Token(scenario));
            request.Headers.Add("X-Tenant-Id", "not-a-uuid");
            using var response = await client.SendAsync(request);
            Assert.Equal((HttpStatusCode)expected, response.StatusCode);
        }
    }

    private static readonly Guid Actor = Guid.Parse("20000000-0000-0000-0000-000000000001");
    private static readonly Guid Tenant = Guid.Parse("10000000-0000-0000-0000-000000000001");
    private static readonly Guid ForeignTenant = Guid.Parse("10000000-0000-0000-0000-000000000002");
    private static readonly Guid Outlet = Guid.Parse("30000000-0000-0000-0000-000000000001");
    private static readonly Guid InactiveOutlet = Guid.Parse("30000000-0000-0000-0000-000000000002");
    private static readonly Guid ForeignOutlet = Guid.Parse("30000000-0000-0000-0000-000000000003");

    [Theory]
    [InlineData("owner", "missing", "active", 403)]
    [InlineData("owner", "foreign", "active", 403)]
    [InlineData("inactive", "valid", "active", 403)]
    [InlineData("staff", "valid", "active", 403)]
    [InlineData("viewer", "valid", "active", 403)]
    [InlineData("admin", "valid", "active", 403)]
    [InlineData("owner", "valid", "missing", 400)]
    [InlineData("owner", "valid", "malformed", 400)]
    [InlineData("owner", "valid", "duplicate", 400)]
    [InlineData("owner", "valid", "inactive", 403)]
    [InlineData("owner", "valid", "foreign", 403)]
    [InlineData("owner", "valid", "active", 503)]
    public async Task OrdersEnforcesScopeBeforeDisabledFeature(string role, string tenant, string outlet, int expected)
    {
        using var factory = new Factory(role);
        using var client = factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            BaseAddress = new Uri("https://localhost"), AllowAutoRedirect = false
        });
        using var request = new HttpRequestMessage(HttpMethod.Get, Route);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", Token("valid"));
        if (tenant != "missing") request.Headers.Add("X-Tenant-Id", (tenant == "foreign" ? ForeignTenant : Tenant).ToString());
        if (outlet == "duplicate") request.Headers.Add("X-Outlet-Id", new[] { Outlet.ToString(), ForeignOutlet.ToString() });
        else if (outlet != "missing") request.Headers.Add("X-Outlet-Id", outlet switch
        {
            "malformed" => "invalid",
            "inactive" => InactiveOutlet.ToString(),
            "foreign" => ForeignOutlet.ToString(),
            _ => Outlet.ToString()
        });
        using var response = await client.SendAsync(request);
        Assert.Equal((HttpStatusCode)expected, response.StatusCode);
        if (expected == 503) Assert.Contains("Orders are not enabled.", await response.Content.ReadAsStringAsync());
    }

    private static T Stub<T>(Func<MethodInfo, object?[]?, object?> handler) where T : class
    {
        var instance = DispatchProxy.Create<T, ScopeProxy>();
        ((ScopeProxy)(object)instance).Handler = handler;
        return instance;
    }

    public class ScopeProxy : DispatchProxy
    {
        public Func<MethodInfo, object?[]?, object?> Handler { get; set; } = null!;
        protected override object? Invoke(MethodInfo? targetMethod, object?[]? args) => Handler(targetMethod!, args);
    }

    private static string Token(string scenario)
    {
        var now = DateTime.UtcNow;
        var key = scenario == "wrong-signature" ? Secret + "-different" : Secret;
        return new JwtSecurityTokenHandler().WriteToken(new JwtSecurityToken(
            issuer: scenario == "wrong-issuer" ? "https://other.invalid/auth/v1" : Issuer,
            audience: scenario == "wrong-audience" ? "other" : "authenticated",
            claims: new[] { new Claim("sub", "20000000-0000-0000-0000-000000000001"), new Claim("role", "authenticated") },
            notBefore: now.AddHours(-2),
            expires: scenario == "expired" ? now.AddMinutes(-10) : now.AddMinutes(10),
            signingCredentials: new SigningCredentials(new SymmetricSecurityKey(Encoding.UTF8.GetBytes(key)), SecurityAlgorithms.HmacSha256)));
    }
}
