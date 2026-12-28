using System.Security.Claims;
using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Services;
using HospitalityOS.Domain.Authorization;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Xunit;

namespace HospitalityOS.Application.Tests;

public sealed class RestaurantRoleAuthorizationTests
{
    [Theory]
    [InlineData(AppRoles.Cashier, Permissions.BillingCheckout, true)]
    [InlineData(AppRoles.Cashier, Permissions.PaymentsCollect, true)]
    [InlineData(AppRoles.Cashier, Permissions.BillingSettle, true)]
    [InlineData(AppRoles.Waiter, Permissions.BillingSettle, false)]
    [InlineData(AppRoles.Cashier, Permissions.OrdersUpdate, false)]
    [InlineData(AppRoles.Waiter, Permissions.OrdersCreate, true)]
    [InlineData(AppRoles.Waiter, Permissions.OrdersUpdate, true)]
    [InlineData(AppRoles.Waiter, Permissions.KotCreate, true)]
    [InlineData(AppRoles.Waiter, Permissions.BillingCheckout, false)]
    [InlineData(AppRoles.Waiter, Permissions.PaymentsCollect, false)]
    [InlineData(AppRoles.KitchenStaff, Permissions.KotUpdateStatus, true)]
    [InlineData(AppRoles.KitchenStaff, Permissions.OrdersUpdate, false)]
    [InlineData(AppRoles.Accountant, Permissions.BillingRead, true)]
    [InlineData(AppRoles.Accountant, Permissions.PaymentsCollect, false)]
    [InlineData(AppRoles.Manager, Permissions.MembersManage, false)]
    [InlineData(AppRoles.Manager, Permissions.BillingCheckout, true)]
    [InlineData(AppRoles.Manager, Permissions.PaymentsCollect, true)]
    [InlineData(AppRoles.Manager, Permissions.BillingSettle, true)]
    [InlineData(AppRoles.Manager, Permissions.TenantManage, false)]
    public async Task Effective_role_grants_control_api_authorization(string role, string permission, bool allowed)
    {
        var tenant = new TenantContext();
        tenant.SetTenant(Guid.NewGuid(), "Restaurant", "restaurant", role);
        tenant.SetEffectivePermissions(RolePermissions.GetPermissionsForRole(role));
        Assert.Equal(allowed, await Authorize(tenant, permission));
    }

    [Theory]
    [InlineData(AppRoles.Owner)]
    [InlineData(AppRoles.Cashier)]
    public async Task Missing_or_revoked_grants_never_fall_back_to_role_defaults(string role)
    {
        var tenant = new TenantContext();
        tenant.SetTenant(Guid.NewGuid(), "Restaurant", "restaurant", role);
        Assert.False(await Authorize(tenant, Permissions.BillingCheckout));
        tenant.SetEffectivePermissions(Array.Empty<string>());
        Assert.False(await Authorize(tenant, Permissions.BillingCheckout));
    }

    [Fact]
    public async Task Missing_tenant_or_unauthenticated_identity_is_denied()
    {
        var tenant = new TenantContext();
        tenant.SetEffectivePermissions(new[] { Permissions.BillingCheckout });
        Assert.False(await Authorize(tenant, Permissions.BillingCheckout));
        tenant.SetTenant(Guid.NewGuid(), "Restaurant", "restaurant", AppRoles.Cashier);
        tenant.SetEffectivePermissions(new[] { Permissions.BillingCheckout });
        Assert.False(await Authorize(tenant, Permissions.BillingCheckout, false));
        tenant.SetEffectivePermissions(new[] { Permissions.PaymentsRefund });
        Assert.False(await Authorize(tenant, Permissions.PaymentsRefund));
    }

    [Theory]
    [InlineData(Permissions.DiningOpenSession)]
    [InlineData(Permissions.DiningCustomerRead)]
    [InlineData(Permissions.DiningCustomerAttach)]
    [InlineData(Permissions.DiningPayableRead)]
    [InlineData(Permissions.DiningBillRequest)]
    public async Task Wtr_reserved_keys_are_denied_even_if_stored_as_effective_grants(string permission)
    {
        Assert.Contains(permission, Permissions.Reserved);
        Assert.DoesNotContain(permission, Permissions.All);
        foreach (var role in AppRoles.All)
        {
            Assert.False(RolePermissions.HasPermission(role, permission));
            Assert.DoesNotContain(permission, RolePermissions.GetPermissionsForRole(role));
            var tenant = new TenantContext();
            tenant.SetTenant(Guid.NewGuid(), "Restaurant", "restaurant", role);
            tenant.SetEffectivePermissions(new[] { permission });
            Assert.False(await Authorize(tenant, permission));
        }
        var custom = new TenantContext();
        custom.SetTenant(Guid.NewGuid(), "Restaurant", "restaurant", "custom_role");
        custom.SetEffectivePermissions(new[] { permission });
        Assert.False(await Authorize(custom, permission));
    }

    private static async Task<bool> Authorize(TenantContext tenant, string permission, bool authenticated = true)
    {
        var requirement = new PermissionRequirement(permission);
        var identity = new ClaimsIdentity(new[] { new Claim(ClaimTypes.NameIdentifier, Guid.NewGuid().ToString()) }, authenticated ? "test" : null);
        var context = new AuthorizationHandlerContext(new[] { requirement }, new ClaimsPrincipal(identity), null);
        await new PermissionHandler(tenant).HandleAsync(context);
        return context.HasSucceeded;
    }
}
