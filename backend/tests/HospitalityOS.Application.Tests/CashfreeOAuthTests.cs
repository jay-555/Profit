using System.Collections.Concurrent;
using System.Net;
using System.Text;
using HospitalityOS.Application.Billing;
using HospitalityOS.Infrastructure.Options;
using HospitalityOS.Infrastructure.Payments;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Xunit;

namespace HospitalityOS.Application.Tests;

public class CashfreeOAuthTests
{
    private const string FakePartnerKey = "test-only";
    private const string FakeClientId = "cf_oauth_client_123";

    [Fact]
    public void Options_RequireOAuthClientIdAndSandbox()
    {
        var missingClientId = new CashfreePartnerOptions
        {
            Enabled = true,
            Environment = "sandbox",
            PartnerApiKey = FakePartnerKey,
            OAuthClientId = ""
        };
        Assert.False(missingClientId.IsOAuthConfigured);

        var prod = new CashfreePartnerOptions
        {
            Enabled = true,
            Environment = "production",
            PartnerApiKey = FakePartnerKey,
            OAuthClientId = FakeClientId
        };
        Assert.False(prod.IsOAuthConfigured);

        var valid = new CashfreePartnerOptions
        {
            Enabled = true,
            Environment = "sandbox",
            PartnerApiKey = FakePartnerKey,
            OAuthClientId = FakeClientId
        };
        Assert.True(valid.IsOAuthConfigured);
    }

    [Fact]
    public async Task StartConnect_And_Callback_ExchangesTokenAndEncryptsGrant()
    {
        var tenantId = Guid.NewGuid();
        var reference = CashfreeOAuthService.Reference(tenantId);
        var handler = new StubHandler(req =>
        {
            Assert.Equal(FakePartnerKey, req.Headers.GetValues("x-partner-apikey").Single());
            if (req.Method == HttpMethod.Get && req.RequestUri!.AbsolutePath.EndsWith("/merchants/" + reference))
                return Json(HttpStatusCode.OK, System.Text.Json.JsonSerializer.Serialize(new {
                    merchant_id=reference,onboarding_status="ACTIVE",product_status=new[]{new {product_name="PG",activation_status="ACTIVE"}}
                }));
            Assert.Equal(FakeClientId, req.Headers.GetValues("oauth-client-id").Single());
            Assert.StartsWith("https://api-sandbox.cashfree.com/partners/", req.RequestUri!.ToString());

            if (req.RequestUri.AbsolutePath.EndsWith("/oauth/auth_link"))
            {
                return Json(HttpStatusCode.OK, """{"auth_link":"https://merchant.cashfree.com/oauth/authorize?code=xyz"}""");
            }
            if (req.RequestUri.AbsolutePath.EndsWith("/oauth/token"))
            {
                return Json(HttpStatusCode.OK, """{"access_token":"cf_tok_secret","refresh_token":"cf_ref_secret","expires_in":3600}""");
            }
            throw new InvalidOperationException($"Unexpected URI: {req.RequestUri}");
        });

        var repo = new InMemoryCashfreeOAuthRepository();
        var protector = new CashfreeGrantProtector(new EphemeralDataProtectionProvider());
        var service = new CashfreeOAuthService(CreateClient(handler), repo, protector, Partner(handler));
        var actorId = Guid.NewGuid();

        var (url, state) = await service.StartConnectAsync(tenantId, actorId, CancellationToken.None);
        Assert.Equal("https://merchant.cashfree.com/oauth/authorize?code=xyz", url);
        var nonce = repo.SingleNonce();
        Assert.Equal(nonce,state);

        var status = await service.CompleteCallbackAsync(tenantId, actorId, nonce, "auth_code_123", null, CancellationToken.None);
        Assert.True(status.Connected);
        Assert.Equal(reference, status.MerchantId);

        var stored = await repo.GetActiveAsync(tenantId, "sandbox", CancellationToken.None);
        Assert.NotNull(stored);
        Assert.DoesNotContain("cf_tok_secret", stored!.EncryptedGrant);
        var roundTrip = protector.Unprotect(tenantId, "sandbox", reference, stored.EncryptedGrant);
        Assert.Equal("cf_tok_secret", roundTrip.AccessToken);

        Assert.True(await service.DisconnectAsync(tenantId, CancellationToken.None));
        Assert.Null(await repo.GetActiveAsync(tenantId, "sandbox", CancellationToken.None));
    }

    [Fact]
    public async Task CompleteCallback_RejectsInvalidStateNonce_WithoutCallingCashfree()
    {
        var called = false;
        var handler = new StubHandler(_ =>
        {
            called = true;
            return Json(HttpStatusCode.OK, "{}");
        });

        var service = new CashfreeOAuthService(
            CreateClient(handler),
            new InMemoryCashfreeOAuthRepository(),
            new CashfreeGrantProtector(new EphemeralDataProtectionProvider()), Partner(handler));

        var ex = await Assert.ThrowsAsync<CashfreeOnboardingException>(() =>
            service.CompleteCallbackAsync(Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), "code", null, CancellationToken.None));

        Assert.Equal(400, ex.StatusCode);
        Assert.False(called);
    }

    [Theory]
    [InlineData("PENDING")]
    [InlineData(null)]
    public async Task OAuthDoesNotStoreGrantForInactiveOrMissingPg(string? pg)
    {
        var tenant=Guid.NewGuid();
        var actor=Guid.NewGuid();
        var reference=CashfreeOAuthService.Reference(tenant);
        var handler=new StubHandler(req=>req.Method==HttpMethod.Get
            ? Json(HttpStatusCode.OK,System.Text.Json.JsonSerializer.Serialize(new {
                merchant_id=reference,onboarding_status="ACTIVE",product_status=new[]{new {product_name="PG",activation_status=pg}}
            }))
            : Json(HttpStatusCode.OK,"""{"access_token":"mock","expires_in":3600}"""));
        var repo=new InMemoryCashfreeOAuthRepository();
        var nonce=Guid.NewGuid();
        await repo.SaveStateNonceAsync(nonce,tenant,actor,CashfreeOAuthService.OAuthStateMode,CancellationToken.None);
        var service=new CashfreeOAuthService(CreateClient(handler),repo,
            new CashfreeGrantProtector(new EphemeralDataProtectionProvider()),Partner(handler));
        var ex=await Assert.ThrowsAsync<CashfreeOnboardingException>(()=>
            service.CompleteCallbackAsync(tenant,actor,nonce,"test",null,CancellationToken.None));
        Assert.Equal(409,ex.StatusCode);
        Assert.Null(await repo.GetActiveAsync(tenant,"sandbox",CancellationToken.None));
    }

    private static CashfreePartnerClient Partner(HttpMessageHandler handler) =>
        new(new HttpClient(handler), Options.Create(new CashfreePartnerOptions
        { Enabled = true, PartnerApiKey = FakePartnerKey, ReturnUrl = "https://example.org" }),
            NullLogger<CashfreePartnerClient>.Instance);

    private static CashfreeOAuthClient CreateClient(HttpMessageHandler handler) =>
        new(
            new HttpClient(handler),
            Options.Create(new CashfreePartnerOptions
            {
                Enabled = true,
                Environment = "sandbox",
                PartnerApiKey = FakePartnerKey,
                OAuthClientId = FakeClientId,
                OAuthRedirectUri = "http://localhost:4200/setup/payments?provider=cashfree",
                ApiVersion = "2023-01-01"
            }),
            NullLogger<CashfreeOAuthClient>.Instance);

    private static HttpResponseMessage Json(HttpStatusCode code, string json) =>
        new(code) { Content = new StringContent(json, Encoding.UTF8, "application/json") };

    private sealed class StubHandler(Func<HttpRequestMessage, HttpResponseMessage> fn) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            Task.FromResult(fn(request));
    }

    private sealed class InMemoryCashfreeOAuthRepository : ICashfreeOAuthRepository
    {
        private readonly ConcurrentDictionary<Guid, (Guid TenantId, Guid ActorId, string Mode)> _nonces = new();
        private readonly ConcurrentDictionary<(Guid TenantId, string Env), CashfreeOAuthConnectionRecord> _connections = new();

        public Guid SingleNonce() => _nonces.Keys.Single();

        public Task SaveStateNonceAsync(Guid nonce, Guid tenantId, Guid actorId, string mode, CancellationToken ct)
        {
            _nonces[nonce] = (tenantId, actorId, mode);
            return Task.CompletedTask;
        }

        public Task<bool> ConsumeStateNonceAsync(Guid nonce, Guid tenantId, Guid actorId, string mode, CancellationToken ct)
        {
            if (_nonces.TryRemove(nonce, out var entry)
                && entry.TenantId == tenantId
                && entry.ActorId == actorId
                && entry.Mode == mode)
            {
                return Task.FromResult(true);
            }
            return Task.FromResult(false);
        }

        public Task<CashfreeOAuthConnectionRecord?> GetActiveAsync(Guid tenantId, string environment, CancellationToken ct) =>
            Task.FromResult(_connections.TryGetValue((tenantId, environment), out var rec) && rec.Active ? rec : null);

        public Task UpsertConnectionAsync(
            Guid tenantId,
            string environment,
            string merchantId,
            string encryptedGrant,
            DateTimeOffset expiresAt,
            Guid actorId,
            CancellationToken ct)
        {
            _connections[(tenantId, environment)] = new CashfreeOAuthConnectionRecord(
                Guid.NewGuid(), tenantId, environment, merchantId, encryptedGrant, expiresAt, true);
            return Task.CompletedTask;
        }

        public Task<bool> DisconnectAsync(Guid tenantId, string environment, CancellationToken ct)
        {
            if (_connections.TryGetValue((tenantId, environment), out var rec) && rec.Active)
            {
                _connections[(tenantId, environment)] = rec with { Active = false, EncryptedGrant = "" };
                return Task.FromResult(true);
            }
            return Task.FromResult(false);
        }
    }
}
