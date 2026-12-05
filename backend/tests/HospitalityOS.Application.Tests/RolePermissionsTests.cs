using HospitalityOS.Domain.Authorization;
using HospitalityOS.Domain.Constants;
using Xunit;

namespace HospitalityOS.Application.Tests;

public class RolePermissionsTests
{
    [Fact]
    public void Owner_Has_All_Permissions()
    {
        foreach (var permission in Permissions.All)
        {
            Assert.True(RolePermissions.HasPermission(AppRoles.Owner, permission));
        }
    }

    [Fact]
    public void Admin_Has_MembersManage_But_Not_TenantManage()
    {
        Assert.True(RolePermissions.HasPermission(AppRoles.Admin, Permissions.MembersManage));
        Assert.False(RolePermissions.HasPermission(AppRoles.Admin, Permissions.TenantManage));
    }

    [Fact]
    public void Staff_Cannot_Manage_Members_Or_Menu_Or_Read_Reports()
    {
        Assert.True(RolePermissions.HasPermission(AppRoles.Staff, Permissions.BookingsManage));
        Assert.True(RolePermissions.HasPermission(AppRoles.Staff, Permissions.MenuRead));
        Assert.False(RolePermissions.HasPermission(AppRoles.Staff, Permissions.MenuManage));
        Assert.False(RolePermissions.HasPermission(AppRoles.Staff, Permissions.MenuToggleAvailability));
        Assert.False(RolePermissions.HasPermission(AppRoles.Staff, Permissions.MembersRead));
        Assert.False(RolePermissions.HasPermission(AppRoles.Staff, Permissions.MembersManage));
        Assert.False(RolePermissions.HasPermission(AppRoles.Staff, Permissions.ReportsRead));
    }

    [Fact]
    public void Viewer_Is_Read_Only()
    {
        Assert.True(RolePermissions.HasPermission(AppRoles.Viewer, Permissions.BookingsRead));
        Assert.True(RolePermissions.HasPermission(AppRoles.Viewer, Permissions.MenuRead));
        Assert.False(RolePermissions.HasPermission(AppRoles.Viewer, Permissions.MenuManage));
        Assert.False(RolePermissions.HasPermission(AppRoles.Viewer, Permissions.MenuToggleAvailability));
        Assert.False(RolePermissions.HasPermission(AppRoles.Viewer, Permissions.BookingsManage));
        Assert.False(RolePermissions.HasPermission(AppRoles.Viewer, Permissions.GuestsManage));
        Assert.False(RolePermissions.HasPermission(AppRoles.Viewer, Permissions.MembersManage));
    }

    [Fact]
    public void Owner_And_Admin_Can_Manage_Menu_And_Toggle_86()
    {
        Assert.True(RolePermissions.HasPermission(AppRoles.Owner, Permissions.MenuRead));
        Assert.True(RolePermissions.HasPermission(AppRoles.Owner, Permissions.MenuManage));
        Assert.True(RolePermissions.HasPermission(AppRoles.Owner, Permissions.MenuToggleAvailability));
        Assert.True(RolePermissions.HasPermission(AppRoles.Admin, Permissions.MenuRead));
        Assert.True(RolePermissions.HasPermission(AppRoles.Admin, Permissions.MenuManage));
        Assert.True(RolePermissions.HasPermission(AppRoles.Admin, Permissions.MenuToggleAvailability));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("superadmin")]
    public void Unknown_Role_Has_No_Permissions(string? role)
    {
        Assert.Empty(RolePermissions.GetPermissionsForRole(role));
        Assert.False(RolePermissions.HasPermission(role, Permissions.TenantRead));
    }
}
