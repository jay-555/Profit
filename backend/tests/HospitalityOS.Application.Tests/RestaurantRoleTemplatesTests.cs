using HospitalityOS.Domain.Authorization;
using HospitalityOS.Domain.Constants;
using Xunit;

namespace HospitalityOS.Application.Tests;

public class RestaurantRoleTemplatesTests
{
    private static readonly string[] RestaurantRoles =
    [
        AppRoles.Manager, AppRoles.Cashier, AppRoles.Waiter, AppRoles.KitchenStaff, AppRoles.Accountant
    ];

    [Fact]
    public void Restaurant_Roles_Authorize_Only_The_Enforced_Template_Subset()
    {
        Assert.Empty(AppRoles.Reserved);
        foreach (var role in RestaurantRoles)
        {
            Assert.True(AppRoles.IsValid(role));
            var live = RolePermissions.GetPermissionsForRole(role);
            var proposed = RestaurantRoleTemplates.GetProposedPermissions(role);
            Assert.NotEmpty(live);
            Assert.All(live, permission =>
            {
                Assert.Contains(permission, proposed);
                Assert.Contains(permission, Permissions.All);
                Assert.True(RolePermissions.HasPermission(role, permission));
            });
            foreach (var permission in proposed.Where(permission => !live.Contains(permission)))
            {
                Assert.Contains(permission, Permissions.Reserved);
                Assert.False(RolePermissions.HasPermission(role, permission));
            }
        }
    }

    [Fact]
    public void Templates_Exclude_Protected_Grants()
    {
        foreach (var role in RestaurantRoles)
        {
            var grants = RestaurantRoleTemplates.GetProposedPermissions(role);
            Assert.DoesNotContain(Permissions.TenantManage, grants);
            Assert.DoesNotContain(Permissions.MembersManage, grants);
            Assert.DoesNotContain(Permissions.RolesManage, grants);
            Assert.DoesNotContain(Permissions.PaymentsRefund, grants);
            Assert.False(RolePermissions.HasPermission(role, Permissions.TenantManage));
            var takesPayments = role is AppRoles.Cashier or AppRoles.Manager;
            Assert.Equal(takesPayments, RolePermissions.HasPermission(role, Permissions.BillingCheckout));
            Assert.Equal(takesPayments, RolePermissions.HasPermission(role, Permissions.PaymentsCollect));
            Assert.Equal(takesPayments, RolePermissions.HasPermission(role, Permissions.BillingSettle));
            Assert.False(RolePermissions.HasPermission(role, Permissions.DiscountsApply));
            Assert.False(RolePermissions.HasPermission(role, Permissions.ReportsOutletRead));
        }
    }

    [Fact]
    public void Unknown_Template_Has_No_Grants() =>
        Assert.Empty(RestaurantRoleTemplates.GetProposedPermissions("unknown"));
}
