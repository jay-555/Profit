using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Menu;
using HospitalityOS.Application.DTOs.Menu;
using System.Reflection;
using System.Security.Claims;
using HospitalityOS.Api.Controllers;
using HospitalityOS.Api.Middleware;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Application.DTOs.Tenants;
using HospitalityOS.Application.Services;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace HospitalityOS.Application.Tests;

public sealed class Phase1OutletRoleAndTaxPolicyTests
{
    [Fact]
    public void OutletTaxPolicyRules_ParseAndValidate_HandlesDbAndConfigFormats()
    {
        Assert.True(OutletTaxPolicyRules.TryParseTreatment("intra_state", out var intra));
        Assert.Equal(GstTreatment.IntraState, intra);
        Assert.True(OutletTaxPolicyRules.TryParseTreatment("InterState", out var inter));
        Assert.Equal(GstTreatment.InterState, inter);
        Assert.True(OutletTaxPolicyRules.TryParseTreatment("zero_rated", out var zero));
        Assert.Equal(GstTreatment.ZeroRated, zero);
        Assert.True(OutletTaxPolicyRules.TryParseTreatment("Exempt", out var exempt));
        Assert.Equal(GstTreatment.Exempt, exempt);

        Assert.True(OutletTaxPolicyRules.TryParsePriceMode("Inclusive", out var inc));
        Assert.Equal(GstPriceMode.Inclusive, inc);

        var normalized = OutletTaxPolicyRules.NormalizeAndValidate(
            new SaveOutletTaxPolicyItem(" Food ", "IntraState", "Inclusive", 250, 250, 0, true));
        Assert.Equal("food", normalized.TaxCategory);
        Assert.Equal("intra_state", normalized.Treatment);
        Assert.Equal("inclusive", normalized.PriceMode);

        Assert.Throws<ArgumentException>(() =>
            OutletTaxPolicyRules.NormalizeAndValidate(
                new SaveOutletTaxPolicyItem("food:sub", "intra_state", "inclusive", 250, 250, 0, true)));
        Assert.Throws<ArgumentException>(() =>
            OutletTaxPolicyRules.NormalizeAndValidate(
                new SaveOutletTaxPolicyItem("food", "intra_state", "inclusive", 250, 250, 500, true)));
        Assert.Throws<ArgumentException>(() =>
            OutletTaxPolicyRules.NormalizeAndValidate(
                new SaveOutletTaxPolicyItem("food", "inter_state", "inclusive", 250, 0, 500, true)));
        Assert.Throws<ArgumentException>(() =>
            OutletTaxPolicyRules.NormalizeAndValidate(
                new SaveOutletTaxPolicyItem("exempt", "exempt", "inclusive", 100, 0, 0, true)));
    }

    [Fact]
    public void OutletTaxPolicyRules_BuildDefaults_GeneratesSchemeSpecificPolicies()
    {
        var regular = OutletTaxPolicyRules.BuildDefaults("regular", "exclusive", new[] { "packaged", "food" });
        var packaged = Assert.Single(regular, p => p.TaxCategory == "packaged");
        Assert.Equal("intra_state", packaged.Treatment);
        Assert.Equal("exclusive", packaged.PriceMode);
        Assert.Equal(250, packaged.CgstBps);
        Assert.Equal(250, packaged.SgstBps);
        Assert.Equal(0, packaged.IgstBps);
        Assert.True(packaged.IsApproved);

        var exemptRow = Assert.Single(regular, p => p.TaxCategory == "exempt");
        Assert.Equal("exempt", exemptRow.Treatment);
        Assert.Equal(0, exemptRow.CgstBps + exemptRow.SgstBps + exemptRow.IgstBps);

        var composition = OutletTaxPolicyRules.BuildDefaults("composition", "inclusive");
        Assert.All(composition, p =>
        {
            Assert.Equal("exempt", p.Treatment);
            Assert.Equal(0, p.CgstBps);
            Assert.Equal(0, p.SgstBps);
            Assert.Equal(0, p.IgstBps);
            Assert.True(p.IsApproved);
        });
    }

    [Fact]
    public async Task TenantEndpoint_IgnoresOutletHeader_ForNonOwners()
    {
        var userId = Guid.NewGuid();
        var tenantId = Guid.NewGuid();
        var outletId = Guid.NewGuid();

        IReadOnlyCollection<string> capturedPermissions = Array.Empty<string>();
        var middleware = new TenantResolutionMiddleware(nextCtx =>
        {
            var tc = nextCtx.RequestServices.GetRequiredService<ITenantContext>();
            capturedPermissions = tc.EffectivePermissions ?? Array.Empty<string>();
            return Task.CompletedTask;
        });

        var tenantContext = new TenantContext();
        var roleStub = new StubOutletRoleService(new OutletScopedAccess(
            "cashier",
            new[] { Permissions.TenantRead, Permissions.BillingRead, Permissions.BillingCheckout, Permissions.PaymentsCollect }));

        var services = new ServiceCollection();
        services.AddSingleton<ITenantContext>(tenantContext);
        services.AddSingleton<IStaffOutletAssignments>(roleStub);
        await using var sp = services.BuildServiceProvider();

        var http = new DefaultHttpContext { RequestServices = sp };
        http.Request.Headers[TenantResolutionMiddleware.TenantHeaderName] = tenantId.ToString("D");
        http.Request.Headers[OutletResolutionMiddleware.HeaderName] = outletId.ToString("D");

        await middleware.InvokeAsync(
            http,
            new StubCurrentUser(userId),
            tenantContext,
            new StubMembershipService(tenantId, "manager", new[] { Permissions.TenantRead, Permissions.OrdersRead }));

        Assert.False(roleStub.Called);
        Assert.DoesNotContain(Permissions.BillingCheckout, capturedPermissions);
        Assert.Contains(Permissions.OrdersRead, capturedPermissions);
    }

    [Theory]
    [InlineData(true, false)]
    [InlineData(true, true)]
    [InlineData(false, false)]
    public async Task OutletEndpoint_RequiresAssignmentBeforeApplyingScopedGrants(bool assigned, bool sharedWrite)
    {
        var tenantId = Guid.NewGuid();
        var outletId = Guid.NewGuid();
        var tenant = new TenantContext();
        tenant.SetTenant(tenantId, "Demo", "demo", "manager");
        tenant.SetEffectivePermissions(new[] { Permissions.TenantRead, Permissions.OrdersRead });
        var outlet = new OutletContext();
        var roles = new StubOutletRoleService(assigned
            ? new OutletScopedAccess("cashier", new[] { Permissions.TenantRead, Permissions.BillingRead }) : null);
        var http = new DefaultHttpContext();
        http.User = new ClaimsPrincipal(new ClaimsIdentity("test"));
        http.SetEndpoint(new Endpoint(null, new EndpointMetadataCollection(
            new RequireOutletAttribute { AllowAssigned = true, RequireTenantGrant = sharedWrite }), "outlet"));
        http.Request.Headers[OutletResolutionMiddleware.HeaderName] = outletId.ToString();
        var menu = DispatchProxy.Create<IMenuService, OutletMenuProxy>();
        ((OutletMenuProxy)menu).Outlet = new OutletDto(outletId, tenantId, "Main", null, true,
            DateTimeOffset.UtcNow, DateTimeOffset.UtcNow);
        var reached = false;
        var middleware = new OutletResolutionMiddleware(_ =>
        {
            reached = true;
            Assert.Equal(outletId, outlet.OutletId);
            Assert.Contains(Permissions.TenantRead, tenant.EffectivePermissions!);
            Assert.Equal(!sharedWrite, tenant.EffectivePermissions!.Contains(Permissions.BillingRead));
            Assert.DoesNotContain(Permissions.OrdersRead, tenant.EffectivePermissions!);
            return Task.CompletedTask;
        });
        await middleware.InvokeAsync(http, tenant, outlet, menu, roles, new StubCurrentUser(Guid.NewGuid()));
        Assert.Equal(assigned, reached);
        Assert.Equal(assigned ? 200 : 403, http.Response.StatusCode);
    }

    public class OutletMenuProxy : DispatchProxy
    {
        public OutletDto Outlet { get; set; } = null!;
        protected override object? Invoke(MethodInfo? method, object?[]? args) =>
            method?.Name == nameof(IMenuService.GetOutletsAsync)
                ? Task.FromResult<IReadOnlyList<OutletDto>>(new[] { Outlet })
                : throw new NotSupportedException();
    }

    [Fact]
    public async Task StaffOutletAssignmentsController_RejectsOwnerOutletRoleOverride()
    {
        var tenantId = Guid.NewGuid();
        var actorId = Guid.NewGuid();
        var outletId = Guid.NewGuid();
        var memberId = Guid.NewGuid();

        var tc = new TenantContext();
        tc.SetTenant(tenantId, "Demo", "demo", AppRoles.Owner);

        var stub = new StubOutletRoleService(null);
        var controller = new StaffOutletAssignmentsController(tc, stub, new StubCurrentUser(actorId), stub);

        var result = await controller.Replace(
            memberId,
            new StaffOutletAssignmentsController.ReplaceRequest(
                null,
                new[] { new StaffOutletAssignmentsController.AssignmentRequestItem(outletId, AppRoles.Owner) }),
            CancellationToken.None);

        var problem = Assert.IsType<ObjectResult>(result);
        Assert.Equal(400, problem.StatusCode);
    }

    private sealed class StubCurrentUser(Guid userId) : ICurrentUserService
    {
        public bool IsAuthenticated => true;
        public Guid? UserId => userId;
        public string? Email => "staff@example.com";
        public string? Role => "authenticated";
    }

    private sealed class StubMembershipService(Guid tenantId, string role, IReadOnlyCollection<string> permissions)
        : ITenantMembershipService
    {
        public Task<UserTenantDto?> GetMembershipAsync(Guid userId, Guid requestedTenantId, CancellationToken ct = default) =>
            Task.FromResult<UserTenantDto?>(requestedTenantId == tenantId
                ? new UserTenantDto(tenantId, "Demo", "demo", role, permissions)
                : null);

        public Task<IReadOnlyList<UserTenantDto>> GetUserTenantsAsync(Guid userId, CancellationToken ct = default) =>
            throw new NotImplementedException();
        public Task<IReadOnlyList<TenantMemberDto>> GetTenantMembersAsync(Guid tenantId1, CancellationToken ct = default) =>
            throw new NotImplementedException();
        public Task<MemberMutationResult> AddMemberByEmailAsync(Guid tenantId1, string email, string role1, string actorRole, Guid actorId, CancellationToken ct = default) =>
            throw new NotImplementedException();
        public Task<MemberMutationResult> UpdateMemberAsync(Guid tenantId1, Guid memberId, string? role1, bool? isActive, string actorRole, Guid actorId, CancellationToken ct = default) =>
            throw new NotImplementedException();
        public Task<MemberMutationResult> RemoveMemberAsync(Guid tenantId1, Guid memberId, string actorRole, Guid actorId, CancellationToken ct = default) =>
            throw new NotImplementedException();
    }

    private sealed class StubOutletRoleService(OutletScopedAccess? access) : IStaffOutletAssignments, IStaffOutletRoleService
    {
        public bool Called { get; private set; }
        public Task<Guid[]> AccessibleIdsAsync(Guid tenantId, Guid userId, CancellationToken ct) =>
            Task.FromResult(Array.Empty<Guid>());
        public Task<Guid[]?> GetAsync(Guid tenantId, Guid memberId, CancellationToken ct) =>
            Task.FromResult<Guid[]?>(Array.Empty<Guid>());
        public Task<bool> ReplaceAsync(Guid tenantId, Guid actorId, Guid memberId, Guid[] outletIds, CancellationToken ct) =>
            Task.FromResult(true);
        public Task<OutletScopedAccess?> GetOutletScopedAccessAsync(Guid tenantId, Guid userId, Guid outletId, CancellationToken ct = default)
        {
            Called = true;
            return Task.FromResult(access);
        }
        public Task<IReadOnlyList<OutletRoleAssignmentDto>?> GetMemberOutletAssignmentsAsync(Guid tenantId, Guid memberId, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<OutletRoleAssignmentDto>?>(Array.Empty<OutletRoleAssignmentDto>());
        public Task<bool> ReplaceMemberOutletAssignmentsAsync(Guid tenantId, Guid actorId, Guid memberId, IReadOnlyList<OutletRoleAssignmentDto> assignments, CancellationToken ct = default) =>
            Task.FromResult(true);
    }
}
