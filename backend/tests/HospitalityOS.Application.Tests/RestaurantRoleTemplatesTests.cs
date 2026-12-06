using HospitalityOS.Domain.Authorization;
using HospitalityOS.Domain.Constants;
using Xunit;

namespace HospitalityOS.Application.Tests;

public class RestaurantRoleTemplatesTests
{
    [Fact]
    public void Templates_Are_Not_Assignable_Or_Authorized()
    {
        foreach (var role in AppRoles.Reserved)
        {
            Assert.False(AppRoles.IsValid(role));
            Assert.Empty(RolePermissions.GetPermissionsForRole(role));
            var proposed = RestaurantRoleTemplates.GetProposedPermissions(role);
            Assert.NotEmpty(proposed);
            foreach (var permission in proposed)
            {
                Assert.True(Permissions.All.Contains(permission) || Permissions.Reserved.Contains(permission));
                Assert.False(RolePermissions.HasPermission(role, permission));
            }
        }
    }

    [Fact]
    public void Templates_Exclude_Protected_Grants()
    {
        foreach (var role in AppRoles.Reserved)
        {
            var grants = RestaurantRoleTemplates.GetProposedPermissions(role);
            Assert.DoesNotContain(Permissions.TenantManage, grants);
            Assert.DoesNotContain(Permissions.MembersManage, grants);
            Assert.DoesNotContain(Permissions.RolesManage, grants);
            Assert.DoesNotContain(Permissions.PaymentsRefund, grants);
        }
    }

    [Fact]
    public void Unknown_Template_Has_No_Grants() =>
        Assert.Empty(RestaurantRoleTemplates.GetProposedPermissions("unknown"));
}
