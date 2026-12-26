using HospitalityOS.Api.Controllers;
using HospitalityOS.Api.Realtime;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Channels;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

namespace HospitalityOS.Application.Tests;

/// <summary>Sample Swiggy and Zomato orders are for development only: a live restaurant must not be able to create one.</summary>
public sealed class ChannelOrdersControllerTests
{
    private static readonly Guid Tenant = Guid.Parse("10000000-0000-0000-0000-000000000001");
    private static readonly Guid Outlet = Guid.Parse("30000000-0000-0000-0000-000000000001");
    private static readonly Guid Actor = Guid.Parse("20000000-0000-0000-0000-000000000001");
    private static readonly ChannelOrderDto Order = new(Guid.Parse("84000000-0000-0000-0000-000000000001"), "swiggy", "SW-1001", "received",
        "simulated", null, "Riya Shah", "9876543210", "12 MG Road, Jaipur", DateTimeOffset.UnixEpoch, 0, []);

    [Theory]
    [InlineData("Production")]
    [InlineData("Staging")]
    public async Task Simulate_IsNotFoundOnALiveServer(string environment)
    {
        var orders = new StubOrders();

        var result = await Controller(orders, environment).Simulate(new("swiggy"), CancellationToken.None);

        Assert.IsType<NotFoundResult>(result);
        Assert.Equal(0, orders.SimulateCalls);
    }

    [Theory]
    [InlineData("Development")]
    [InlineData("Testing")]
    public async Task Simulate_CreatesASampleOrderInDevelopmentAndTests(string environment)
    {
        var orders = new StubOrders();

        var result = await Controller(orders, environment).Simulate(new("swiggy"), CancellationToken.None);

        Assert.Equal(StatusCodes.Status201Created, Assert.IsType<ObjectResult>(result).StatusCode);
        Assert.Equal(1, orders.SimulateCalls);
    }

    [Theory]
    [InlineData("Production", false)]
    [InlineData("Development", true)]
    public async Task List_OffersSampleOrdersOnlyInDevelopment_AndAlwaysReturnsTheQueue(string environment, bool offered)
    {
        var result = await Controller(new StubOrders(), environment).List(CancellationToken.None);

        var list = Assert.IsType<ChannelOrderList>(Assert.IsType<OkObjectResult>(result).Value);
        Assert.Equal(offered, list.SimulatedFeed);
        Assert.Equal(Order.Id, Assert.Single(list.Orders).Id);
    }

    private static ChannelOrdersController Controller(StubOrders orders, string environment)
    {
        var configuration = new ConfigurationBuilder().Build();
        var notifier = new LiveTableNotifier(null!, new LiveTableSubscriptions(), new LiveTableNotificationQueue(), configuration, NullLogger<LiveTableNotifier>.Instance);
        return new(orders, new FakeTenant(), new FakeOutlet(), new FakeUser(), notifier, new StubEnvironment(environment))
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() }
        };
    }

    private sealed class StubOrders : IChannelOrderRepository
    {
        public int SimulateCalls { get; private set; }

        public Task<ChannelOrderListResult> ListAsync(Guid tenant, Guid outlet, Guid actor, CancellationToken ct) =>
            Task.FromResult(new ChannelOrderListResult(200, new([Order], SimulatedFeed: true)));

        public Task<ChannelOrderResult> SimulateAsync(Guid tenant, Guid outlet, Guid actor, string channel, bool includeUnmapped, CancellationToken ct)
        {
            SimulateCalls++;
            return Task.FromResult(new ChannelOrderResult(201, Order));
        }

        public Task<ChannelOrderResult> ReceiveAsync(Guid tenant, Guid outlet, Guid actor, IncomingChannelOrder incoming, CancellationToken ct) => throw new NotSupportedException();
        public Task<ChannelOrderResult> MapItemAsync(Guid tenant, Guid outlet, Guid actor, Guid orderId, Guid itemId, Guid menuItemId, CancellationToken ct) => throw new NotSupportedException();
        public Task<ChannelOrderResult> AcceptAsync(Guid tenant, Guid outlet, Guid actor, Guid orderId, CancellationToken ct) => throw new NotSupportedException();
        public Task<ChannelOrderResult> RejectAsync(Guid tenant, Guid outlet, Guid actor, Guid orderId, string? reason, CancellationToken ct) => throw new NotSupportedException();
        public Task<ChannelOrderResult> ReadyAsync(Guid tenant, Guid outlet, Guid actor, Guid orderId, CancellationToken ct) => throw new NotSupportedException();
    }

    private sealed class FakeTenant : ITenantContext
    {
        public Guid? TenantId => Tenant;
        public string? TenantName => "Fixture";
        public string? TenantSlug => "fixture";
        public string? MembershipRole => AppRoles.Owner;
        public IReadOnlyCollection<string> EffectivePermissions => HospitalityOS.Domain.Authorization.RolePermissions.GetPermissionsForRole(AppRoles.Owner);
        public bool HasTenant => true;
        public void SetTenant(Guid tenantId, string tenantName, string tenantSlug, string membershipRole) { }
    }

    private sealed class FakeOutlet : IOutletContext
    {
        public Guid? OutletId => Outlet;
        public void SetOutlet(Guid outletId) { }
    }

    private sealed class FakeUser : ICurrentUserService
    {
        public Guid? UserId => Actor;
        public string? Email => "cashier@test.local";
        public string? Role => "authenticated";
        public bool IsAuthenticated => true;
    }

    private sealed class StubEnvironment(string name) : IHostEnvironment
    {
        public string EnvironmentName { get; set; } = name;
        public string ApplicationName { get; set; } = "HospitalityOS.Api";
        public string ContentRootPath { get; set; } = AppContext.BaseDirectory;
        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
    }
}
