using System.Collections.Concurrent;
using System.Net;
using System.Text;
using HospitalityOS.Application.Billing;
using HospitalityOS.Infrastructure.Options;
using HospitalityOS.Infrastructure.Payments;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Xunit;

namespace HospitalityOS.Application.Tests;

public class CashfreeOnboardingTests
{
    private const string FakePartnerKey = "test-only";

    [Fact]
    public void Options_RequireEnabledSandboxAndApiKey()
    {
        var prod = new CashfreePartnerOptions { Enabled = true, Environment = "production", PartnerApiKey = FakePartnerKey };
        Assert.False(prod.IsConfigured);

        var missingKey = new CashfreePartnerOptions { Enabled = true, Environment = "sandbox", PartnerApiKey = "" };
        Assert.False(missingKey.IsConfigured);

        var disabled = new CashfreePartnerOptions { Enabled = false, Environment = "sandbox", PartnerApiKey = FakePartnerKey };
        Assert.False(disabled.IsConfigured);

        var valid = new CashfreePartnerOptions { Enabled = true, Environment = "sandbox", PartnerApiKey = FakePartnerKey };
        Assert.True(valid.IsConfigured);
    }

    [Theory]
    [InlineData("CREATED", null, CashfreeOnboardingStatuses.PendingKyc)]
    [InlineData("EMAIL_VERIFIED", null, CashfreeOnboardingStatuses.PendingKyc)]
    [InlineData("UNDER_REVIEW", null, CashfreeOnboardingStatuses.UnderReview)]
    [InlineData("ACTIVE", "ACTIVE", CashfreeOnboardingStatuses.Active)]
    [InlineData("ACTIVE", "PENDING", CashfreeOnboardingStatuses.UnderReview)]
    [InlineData("REJECTED", null, CashfreeOnboardingStatuses.Rejected)]
    [InlineData("SOME_FUTURE_CASHFREE_STATUS", null, CashfreeOnboardingStatuses.Unknown)]
    [InlineData(null, null, CashfreeOnboardingStatuses.Unknown)]
    public void StatusMapper_MapsExplicitlyAndNeverMapsUnknownToActive(
        string? rawStatus,
        string? pgStatus,
        string expected)
    {
        Assert.Equal(expected, CashfreeStatusMapper.Map(rawStatus, pgStatus));
    }

    [Fact]
    public async Task StartAsync_CreatesSandboxMerchantAndGeneratesLink_WithoutDuplicatingOnRetry()
    {
        var handler = new SequenceHandler(req =>
        {
            Assert.Equal(FakePartnerKey, req.Headers.GetValues("x-partner-apikey").Single());
            Assert.Equal("2023-01-01", req.Headers.GetValues("x-api-version").Single());
            Assert.StartsWith("https://api-sandbox.cashfree.com/partners/", req.RequestUri!.ToString());

            if (req.Method == HttpMethod.Post && req.RequestUri.AbsolutePath.EndsWith("/partners/merchants"))
            {
                return JsonResponse(HttpStatusCode.OK, """{"merchant_id":"bd_test","onboarding_status":"CREATED"}""");
            }
            if (req.Method == HttpMethod.Post && req.RequestUri.AbsolutePath.EndsWith("/onboarding_link"))
            {
                return JsonResponse(HttpStatusCode.OK, """{"onboarding_link":"https://merchant.cashfree.com/onboarding?token=abc"}""");
            }
            throw new InvalidOperationException($"Unexpected request: {req.Method} {req.RequestUri}");
        });

        var client = CreateClient(handler);
        var repo = new InMemoryCashfreeOnboardingRepository();
        var service = new CashfreeOnboardingService(client, repo);
        var tenantId = Guid.NewGuid();
        var actorId = Guid.NewGuid();

        var first = await service.StartAsync(tenantId, actorId, "Spice Garden", "owner@spice.in", CancellationToken.None);
        Assert.Equal(CashfreeOnboardingStatuses.PendingKyc, first.Onboarding.Status);
        Assert.Equal("https://merchant.cashfree.com/onboarding?token=abc", first.OnboardingLink);
        Assert.Equal(1, handler.Count(HttpMethod.Post, "/partners/merchants"));

        // Second call reuses the persisted merchant and only requests a fresh link.
        var second = await service.StartAsync(tenantId, actorId, "Spice Garden", "owner@spice.in", CancellationToken.None);
        Assert.Equal(first.Onboarding.MerchantId, second.Onboarding.MerchantId);
        Assert.Equal(1, handler.Count(HttpMethod.Post, "/partners/merchants"));
        Assert.Equal(2, handler.Count(HttpMethod.Post, "/onboarding_link"));
    }

    [Fact]
    public async Task StartAsync_RecoversFromCashfree409Conflict_ViaGetStatus()
    {
        var handler = new SequenceHandler(req =>
        {
            if (req.Method == HttpMethod.Post && req.RequestUri!.AbsolutePath.EndsWith("/partners/merchants"))
            {
                return JsonResponse(HttpStatusCode.Conflict, """{"code":"merchant_already_exists"}""");
            }
            if (req.Method == HttpMethod.Get && req.RequestUri!.AbsolutePath.Contains("/partners/merchants/bd_"))
            {
                return JsonResponse(HttpStatusCode.OK, """{"merchant_id":"bd_existing","onboarding_status":"UNDER_REVIEW"}""");
            }
            if (req.Method == HttpMethod.Post && req.RequestUri!.AbsolutePath.EndsWith("/onboarding_link"))
            {
                return JsonResponse(HttpStatusCode.OK, """{"onboarding_link":"https://merchant.cashfree.com/onboarding?token=recovered"}""");
            }
            throw new InvalidOperationException($"Unexpected request: {req.Method} {req.RequestUri}");
        });

        var service = new CashfreeOnboardingService(CreateClient(handler), new InMemoryCashfreeOnboardingRepository());
        var result = await service.StartAsync(Guid.NewGuid(), Guid.NewGuid(), "Cafe", "a@b.com", CancellationToken.None);

        Assert.Equal(CashfreeOnboardingStatuses.UnderReview, result.Onboarding.Status);
        Assert.Equal("https://merchant.cashfree.com/onboarding?token=recovered", result.OnboardingLink);
    }

    [Fact]
    public async Task StartAsync_RejectsConcurrentCreationLeaseConflict()
    {
        var repo = new InMemoryCashfreeOnboardingRepository();
        var tenantId = Guid.NewGuid();
        await repo.AcquireCreationLeaseAsync(tenantId, "sandbox", CashfreeOnboardingService.DeterministicMerchantId(tenantId), Guid.NewGuid(), CancellationToken.None);

        var service = new CashfreeOnboardingService(CreateClient(new SequenceHandler(_ => JsonResponse(HttpStatusCode.OK, "{}"))), repo);
        var ex = await Assert.ThrowsAsync<CashfreeOnboardingException>(() =>
            service.StartAsync(tenantId, Guid.NewGuid(), "Cafe", "a@b.com", CancellationToken.None));

        Assert.Equal(409, ex.StatusCode);
    }

    [Fact]
    public async Task StartAsync_ReleasesLeaseOnFailure_SoRetrySucceedsImmediately()
    {
        var attempt = 0;
        var handler = new SequenceHandler(req =>
        {
            attempt++;
            if (attempt == 1)
                return JsonResponse(HttpStatusCode.ServiceUnavailable, """{"message":"down"}""");
            if (req.Method == HttpMethod.Post && req.RequestUri!.AbsolutePath.EndsWith("/partners/merchants"))
                return JsonResponse(HttpStatusCode.OK, """{"onboarding_status":"CREATED"}""");
            if (req.Method == HttpMethod.Post && req.RequestUri!.AbsolutePath.EndsWith("/onboarding_link"))
                return JsonResponse(HttpStatusCode.OK, """{"onboarding_link":"https://merchant.cashfree.com/onboarding?token=retried"}""");
            throw new InvalidOperationException();
        });

        var service = new CashfreeOnboardingService(CreateClient(handler), new InMemoryCashfreeOnboardingRepository());
        var tenantId = Guid.NewGuid();
        var actorId = Guid.NewGuid();

        var err = await Assert.ThrowsAsync<CashfreeOnboardingException>(() =>
            service.StartAsync(tenantId, actorId, "Cafe", "a@b.com", CancellationToken.None));
        Assert.Equal(503, err.StatusCode);

        var ok = await service.StartAsync(tenantId, actorId, "Cafe", "a@b.com", CancellationToken.None);
        Assert.Equal(CashfreeOnboardingStatuses.PendingKyc, ok.Onboarding.Status);
    }

    [Fact]
    public async Task Client_SurfacesEmailCollision_When409FollowedBy404()
    {
        var handler = new SequenceHandler(req =>
        {
            if (req.Method == HttpMethod.Post)
                return JsonResponse(HttpStatusCode.Conflict, """{"code":"merchant_already_exists"}""");
            return JsonResponse(HttpStatusCode.NotFound, """{"message":"not found"}""");
        });

        var client = CreateClient(handler);
        var ex = await Assert.ThrowsAsync<CashfreeOnboardingException>(() =>
            client.CreateOrGetMerchantAsync(new CashfreeMerchantCreateCommand("bd_1", "Cafe", "used@b.com", null, null), CancellationToken.None));

        Assert.Equal(409, ex.StatusCode);
        Assert.Contains("email", ex.Message, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task Client_HandlesMissingCredentialsAndFailedApiCalls_WithoutLeakingSecret()
    {
        var unconfiguredService = new CashfreeOnboardingService(
            CreateClient(new SequenceHandler(_ => JsonResponse(HttpStatusCode.OK, "{}")), enabled: false),
            new InMemoryCashfreeOnboardingRepository());
        var missingEx = await Assert.ThrowsAsync<CashfreeOnboardingException>(() =>
            unconfiguredService.StartAsync(Guid.NewGuid(), Guid.NewGuid(), "Cafe", "a@b.com", CancellationToken.None));
        Assert.Equal(503, missingEx.StatusCode);

        var unauthorizedService = new CashfreeOnboardingService(
            CreateClient(new SequenceHandler(_ => JsonResponse(HttpStatusCode.Unauthorized, """{"message":"Invalid partner key"}"""))),
            new InMemoryCashfreeOnboardingRepository());
        var authEx = await Assert.ThrowsAsync<CashfreeOnboardingException>(() =>
            unauthorizedService.StartAsync(Guid.NewGuid(), Guid.NewGuid(), "Cafe", "a@b.com", CancellationToken.None));
        Assert.Equal(502, authEx.StatusCode);
        Assert.DoesNotContain(FakePartnerKey, authEx.Message);
    }

    [Fact]
    public async Task RefreshStatusAsync_IsTenantIsolatedAndUpdatesAuthoritativeStatus()
    {
        var handler = new SequenceHandler(req =>
        {
            if (req.Method == HttpMethod.Post && req.RequestUri!.AbsolutePath.EndsWith("/partners/merchants"))
                return JsonResponse(HttpStatusCode.OK, """{"onboarding_status":"CREATED"}""");
            if (req.Method == HttpMethod.Post && req.RequestUri!.AbsolutePath.EndsWith("/onboarding_link"))
                return JsonResponse(HttpStatusCode.OK, """{"onboarding_link":"https://merchant.cashfree.com/onboarding?token=t1"}""");
            if (req.Method == HttpMethod.Get)
                return JsonResponse(HttpStatusCode.OK, """{"merchant_id":"REPLACE_ME","onboarding_status":"ACTIVE","product_status":[{"product_name":"PG","activation_status":"ACTIVE"}]}""".Replace("REPLACE_ME",req.RequestUri!.Segments.Last()));
            throw new InvalidOperationException();
        });

        var repo = new InMemoryCashfreeOnboardingRepository();
        var service = new CashfreeOnboardingService(CreateClient(handler), repo);
        var tenantA = Guid.NewGuid();
        var tenantB = Guid.NewGuid();

        await service.StartAsync(tenantA, Guid.NewGuid(), "Tenant A", "a@b.com", CancellationToken.None);

        // Tenant B cannot refresh Tenant A's onboarding.
        var notFoundEx = await Assert.ThrowsAsync<CashfreeOnboardingException>(() =>
            service.RefreshStatusAsync(tenantB, CancellationToken.None));
        Assert.Equal(404, notFoundEx.StatusCode);

        var refreshed = await service.RefreshStatusAsync(tenantA, CancellationToken.None);
        Assert.Equal(CashfreeOnboardingStatuses.Active, refreshed.Status);
        Assert.NotNull(refreshed.LastSyncedAt);
    }

    [Theory]
    [InlineData("merchant_123","owner@example.org","ACTIVE","ACTIVE",200)]
    [InlineData("merchant_123","owner@example.org","ACTIVE",null,409)]
    [InlineData("merchant_123","owner@example.org","ACTIVE","PENDING",409)]
    [InlineData("merchant_123","owner@example.org","Email Verified","ACTIVE",409)]
    [InlineData("other","owner@example.org","ACTIVE","ACTIVE",502)]
    [InlineData("merchant_123","someone@example.org","ACTIVE","ACTIVE",403)]
    public async Task LinkRequiresMatchingIdentityAndPg(string id,string email,string onboarding,string? pg,int expected)
    {
        var handler=new SequenceHandler(req=>{
            Assert.Equal(HttpMethod.Get,req.Method);
            Assert.EndsWith("/partners/merchants/merchant_123",req.RequestUri!.AbsolutePath);
            return JsonResponse(HttpStatusCode.OK, System.Text.Json.JsonSerializer.Serialize(new {
                merchant_id=id,merchant_email=email,onboarding_status=onboarding,
                product_status=new[]{new { product_name="PG",activation_status=pg }}
            }));
        });
        var repo=new InMemoryCashfreeOnboardingRepository();
        var service=new CashfreeOnboardingService(CreateClient(handler),repo);
        var tenant=Guid.NewGuid();
        Task<CashfreeOnboardingView> Link() => service.LinkExistingAsync(tenant,Guid.NewGuid(),"Owner@example.org",
            new(" merchant_123 ",null),CancellationToken.None);
        if(expected==200) Assert.Equal("active",(await Link()).Status);
        else
        {
            var ex=await Assert.ThrowsAsync<CashfreeOnboardingException>(Link);
            Assert.Equal(expected,ex.StatusCode);
            Assert.Null(await repo.GetAsync(tenant,"sandbox",CancellationToken.None));
        }
    }

    [Fact]
    public async Task DisabledEmbeddedAndStandardLinksExplainAlternatives()
    {
        var handler=new SequenceHandler(_=>JsonResponse(HttpStatusCode.Forbidden,"""{"code":"feature_not_enabled"}"""));
        var ex=await Assert.ThrowsAsync<CashfreeOnboardingException>(()=>
            CreateClient(handler).CreateOnboardingLinkAsync("shop",CancellationToken.None));
        Assert.Contains("OAuth",ex.Message);
    }

    private static CashfreePartnerClient CreateClient(HttpMessageHandler handler, bool enabled = true) =>
        new(
            new HttpClient(handler),
            Options.Create(new CashfreePartnerOptions
            {
                Enabled = enabled,
                Environment = "sandbox",
                PartnerApiKey = FakePartnerKey,
                ApiVersion = "2023-01-01",
                ReturnUrl = "https://sandbox.bhookdesk.local/setup/payments"
            }),
            NullLogger<CashfreePartnerClient>.Instance);

    private static HttpResponseMessage JsonResponse(HttpStatusCode code, string json) =>
        new(code) { Content = new StringContent(json, Encoding.UTF8, "application/json") };

    private sealed class SequenceHandler(Func<HttpRequestMessage, HttpResponseMessage> responder) : HttpMessageHandler
    {
        private readonly List<(HttpMethod Method, string Path)> _calls = [];

        public int Count(HttpMethod method, string pathSuffix) =>
            _calls.Count(c => c.Method == method && c.Path.EndsWith(pathSuffix, StringComparison.Ordinal));

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            _calls.Add((request.Method, request.RequestUri?.AbsolutePath ?? ""));
            return Task.FromResult(responder(request));
        }
    }

    private sealed class InMemoryCashfreeOnboardingRepository : ICashfreeOnboardingRepository
    {
        private readonly ConcurrentDictionary<(Guid TenantId, string Env), (CashfreeMerchantRecord Record, bool Leased)> _records = new();

        public Task<CashfreeMerchantRecord> LinkAsync(Guid tenantId, Guid actorId, string merchantId,
            string? previousMerchantId, CancellationToken ct)
        {
            var record = new CashfreeMerchantRecord(Guid.NewGuid(), tenantId, "sandbox", merchantId,
                "active", "ACTIVE", DateTimeOffset.UtcNow);
            _records[(tenantId,"sandbox")] = (record,false);
            return Task.FromResult(record);
        }

        public Task<CashfreeMerchantRecord?> GetAsync(Guid tenantId, string environment, CancellationToken ct) =>
            Task.FromResult(_records.TryGetValue((tenantId, environment), out var entry) ? entry.Record : null);

        public Task<CashfreeMerchantRecord?> AcquireCreationLeaseAsync(
            Guid tenantId,
            string environment,
            string deterministicMerchantId,
            Guid actorId,
            CancellationToken ct)
        {
            var created = new CashfreeMerchantRecord(
                Guid.NewGuid(),
                tenantId,
                environment,
                deterministicMerchantId,
                CashfreeOnboardingStatuses.Creating,
                null,
                null);

            if (_records.TryAdd((tenantId, environment), (created, true)))
            {
                return Task.FromResult<CashfreeMerchantRecord?>(created);
            }

            var existing = _records[(tenantId, environment)];
            if (existing.Record.OnboardingStatus != CashfreeOnboardingStatuses.Creating)
            {
                return Task.FromResult<CashfreeMerchantRecord?>(existing.Record);
            }
            if (!existing.Leased)
            {
                _records[(tenantId, environment)] = (existing.Record, true);
                return Task.FromResult<CashfreeMerchantRecord?>(existing.Record);
            }
            return Task.FromResult<CashfreeMerchantRecord?>(null);
        }

        public Task ReleaseCreationLeaseAsync(Guid tenantId, string environment, CancellationToken ct)
        {
            if (_records.TryGetValue((tenantId, environment), out var entry)
                && entry.Record.OnboardingStatus == CashfreeOnboardingStatuses.Creating)
            {
                _records[(tenantId, environment)] = (entry.Record, false);
            }
            return Task.CompletedTask;
        }

        public Task<CashfreeMerchantRecord> SaveSyncedStatusAsync(
            Guid tenantId,
            string environment,
            string merchantId,
            string onboardingStatus,
            string? rawStatus,
            CancellationToken ct)
        {
            var updated = new CashfreeMerchantRecord(
                _records[(tenantId, environment)].Record.Id,
                tenantId,
                environment,
                merchantId,
                onboardingStatus,
                rawStatus,
                DateTimeOffset.UtcNow);
            _records[(tenantId, environment)] = (updated, false);
            return Task.FromResult(updated);
        }
    }
}
