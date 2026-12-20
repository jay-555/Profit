using HospitalityOS.Api.Controllers;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace HospitalityOS.Application.Tests;

public sealed class PosSettlementScenarioTests
{
    [Fact]
    public async Task Complete_Rejects_Unsent_Items()
    {
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Orders:Enabled"] = "true",
                ["Kot:Enabled"] = "true",
                ["Billing:Enabled"] = "true",
                ["Billing:SettlementEnabled"] = "true"
            })
            .Build();
        var controller = new OrderSettlementController(
            new StubSettlement(),
            new StubTenant(),
            new StubOutlet(),
            new StubUser(),
            config,
            notifier: null!,
            NullLogger<OrderSettlementController>.Instance)
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() }
        };

        var result = await controller.Complete(Guid.NewGuid(), new SettlementInput(3), CancellationToken.None);
        var problem = Assert.IsType<ObjectResult>(result);
        Assert.Equal(409, problem.StatusCode);
    }

    private sealed class StubSettlement : IOrderSettlementRepository
    {
        public Task<BillingResult<OrderSettlement>> CompleteAsync(BillingScope scope, Guid orderId, long expectedVersion, CancellationToken ct) =>
            Task.FromResult(new BillingResult<OrderSettlement>(BillingOutcome.Conflict, ErrorCode: "unsent_items"));
    }

    private sealed class StubTenant : ITenantContext
    {
        public Guid? TenantId { get; } = Guid.NewGuid();
        public string? TenantName => "Desk";
        public string? TenantSlug => "desk";
        public string? MembershipRole => AppRoles.Owner;
        public bool HasTenant => true;
        public IReadOnlyCollection<string>? EffectivePermissions { get; } =
            [Permissions.BillingCheckout, Permissions.PaymentsCollect, Permissions.BillingRead, Permissions.OrdersUpdate];
        public void SetTenant(Guid tenantId, string tenantName, string tenantSlug, string membershipRole) { }
    }

    private sealed class StubOutlet : IOutletContext
    {
        public Guid? OutletId { get; } = Guid.NewGuid();
        public void SetOutlet(Guid id) { }
    }

    private sealed class StubUser : ICurrentUserService
    {
        public Guid? UserId { get; } = Guid.NewGuid();
        public string? Email => "owner@test.com";
        public string? Role => "authenticated";
        public bool IsAuthenticated => true;
    }
}
