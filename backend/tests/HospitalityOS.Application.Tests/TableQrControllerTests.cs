using System.Reflection;
using HospitalityOS.Api.Authorization;
using HospitalityOS.Api.Controllers;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Xunit;

namespace HospitalityOS.Application.Tests;

public sealed class TableQrControllerTests
{
    private static readonly Guid Table = Guid.Parse("40000000-0000-0000-0000-000000000001");

    [Fact]
    public void OnlyPeopleWhoManageTheRestaurantCanReachTheCodes()
    {
        Assert.Equal(Permissions.TenantManage, typeof(TableQrController).GetCustomAttribute<RequirePermissionAttribute>()?.Policy);
        Assert.NotNull(typeof(TableQrController).GetCustomAttribute<RequireOutletAttribute>());
    }

    [Fact]
    public async Task SetEnabled_SavesTheChoiceAndReturnsTheSetup()
    {
        var codes = new StubCodes();
        var result = await Controller(codes).SetEnabled(new(true), CancellationToken.None);
        Assert.True(Assert.IsType<TableQrSetup>(Assert.IsType<OkObjectResult>(result).Value).Enabled);
    }

    [Fact]
    public async Task SetEnabled_RejectsAMissingChoice()
    {
        var codes = new StubCodes();
        var result = await Controller(codes).SetEnabled(new(null), CancellationToken.None);
        Assert.Equal(400, Assert.IsType<ObjectResult>(result).StatusCode);
        Assert.False(codes.Enabled);
    }

    [Theory]
    [InlineData(TableQrWriteResult.UnknownTable, 404)]
    [InlineData(TableQrWriteResult.OutletMissing, 404)]
    [InlineData(TableQrWriteResult.NotSetUp, 503)]
    public async Task ReplaceCode_ExplainsWhyItCouldNotBeReplaced(TableQrWriteResult outcome, int status)
    {
        var result = await Controller(new StubCodes { Outcome = outcome }).ReplaceCode(Table, CancellationToken.None);
        Assert.Equal(status, Assert.IsType<ObjectResult>(result).StatusCode);
    }

    [Fact]
    public async Task NoSelectedOutlet_IsRefused()
    {
        var controller = new TableQrController(new StubCodes(), new FakeTenant(), new FakeOutlet(null), new FakeUser());
        Assert.IsType<ForbidResult>(await controller.Get(CancellationToken.None));
        Assert.IsType<ForbidResult>(await controller.CreateMissingCodes(CancellationToken.None));
    }

    [Fact]
    public void Tokens_AreUniqueAndSafeInAWebAddress()
    {
        var tokens = Enumerable.Range(0, 500).Select(_ => TableQrToken.New()).ToArray();
        Assert.Equal(tokens.Length, tokens.Distinct().Count());
        Assert.All(tokens, token => Assert.Matches("^[A-Za-z0-9_-]{22}$", token));
    }

    private static TableQrController Controller(StubCodes codes) =>
        new(codes, new FakeTenant(), new FakeOutlet(Guid.Parse("30000000-0000-0000-0000-000000000001")), new FakeUser())
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() }
        };

    private sealed class StubCodes : ITableQrRepository
    {
        public bool Enabled { get; private set; }
        public TableQrWriteResult Outcome { get; init; } = TableQrWriteResult.Saved;

        public Task<TableQrSetup> GetAsync(Guid tenantId, Guid outletId, CancellationToken ct) =>
            Task.FromResult(new TableQrSetup(true, Enabled, []));

        public Task<TableQrWriteResult> SetEnabledAsync(Guid tenantId, Guid outletId, Guid userId, bool enabled, CancellationToken ct)
        {
            Enabled = enabled;
            return Task.FromResult(Outcome);
        }

        public Task<TableQrWriteResult> CreateMissingCodesAsync(Guid tenantId, Guid outletId, Guid userId, CancellationToken ct) =>
            Task.FromResult(Outcome);

        public Task<TableQrWriteResult> ReplaceCodeAsync(Guid tenantId, Guid outletId, Guid tableId, Guid userId, CancellationToken ct) =>
            Task.FromResult(Outcome);
    }

    private sealed class FakeTenant : ITenantContext
    {
        public Guid? TenantId => Guid.Parse("10000000-0000-0000-0000-000000000001");
        public string? TenantName => "Fixture";
        public string? TenantSlug => "fixture";
        public string? MembershipRole => AppRoles.Owner;
        public IReadOnlyCollection<string> EffectivePermissions => [Permissions.TenantManage];
        public bool HasTenant => true;
        public void SetTenant(Guid tenantId, string tenantName, string tenantSlug, string membershipRole) { }
    }

    private sealed class FakeOutlet(Guid? id) : IOutletContext
    {
        public Guid? OutletId => id;
        public void SetOutlet(Guid outletId) { }
    }

    private sealed class FakeUser : ICurrentUserService
    {
        public Guid? UserId => Guid.Parse("20000000-0000-0000-0000-000000000001");
        public string? Email => "owner@example.invalid";
        public string? Role => "authenticated";
        public bool IsAuthenticated => true;
    }
}
