using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Net.Http.Headers;
using System.Security.Claims;
using System.Text;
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

    private sealed class Factory : WebApplicationFactory<Program>
    {
        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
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
