using HospitalityOS.Domain.Authorization;
using HospitalityOS.Domain.Constants;
using Xunit;

namespace HospitalityOS.Application.Tests;

public class RolePermissionsTests
{
    [Fact]
    public void Reserved_Permissions_Are_Unique_And_Not_Granted()
    {
        Assert.Equal(Permissions.Reserved.Count, Permissions.Reserved.Distinct(StringComparer.OrdinalIgnoreCase).Count());
        foreach (var permission in Permissions.Reserved)
        {
            Assert.DoesNotContain(permission, Permissions.All);
            foreach (var role in AppRoles.All)
                Assert.False(RolePermissions.HasPermission(role, permission));
        }
    }

    [Theory]
    [InlineData("owner")]
    [InlineData("admin")]
    [InlineData("staff")]
    [InlineData("viewer")]
    public void Unknown_Permission_Is_Denied(string role)
    {
        Assert.False(RolePermissions.HasPermission(role, "unknown:permission"));
        Assert.False(RolePermissions.HasPermission(role, ""));
    }

    [Fact]
    public void Returned_Grants_Cannot_Mutate_Role_Map()
    {
        var grants = RolePermissions.GetPermissionsForRole(AppRoles.Staff);
        Assert.Throws<NotSupportedException>(() => ((ICollection<string>)grants).Add(Permissions.TenantManage));
        Assert.False(RolePermissions.HasPermission(AppRoles.Staff, Permissions.TenantManage));
    }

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
    public void Staff_Cannot_Manage_Members_Or_Menu_Or_Inventory_Or_Read_Reports()
    {
        Assert.True(RolePermissions.HasPermission(AppRoles.Staff, Permissions.BookingsManage));
        Assert.True(RolePermissions.HasPermission(AppRoles.Staff, Permissions.MenuRead));
        Assert.True(RolePermissions.HasPermission(AppRoles.Staff, Permissions.InventoryRead));
        Assert.False(RolePermissions.HasPermission(AppRoles.Staff, Permissions.InventoryManage));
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
        Assert.True(RolePermissions.HasPermission(AppRoles.Viewer, Permissions.InventoryRead));
        Assert.False(RolePermissions.HasPermission(AppRoles.Viewer, Permissions.InventoryManage));
        Assert.False(RolePermissions.HasPermission(AppRoles.Viewer, Permissions.MenuManage));
        Assert.False(RolePermissions.HasPermission(AppRoles.Viewer, Permissions.MenuToggleAvailability));
        Assert.False(RolePermissions.HasPermission(AppRoles.Viewer, Permissions.BookingsManage));
        Assert.False(RolePermissions.HasPermission(AppRoles.Viewer, Permissions.GuestsManage));
        Assert.False(RolePermissions.HasPermission(AppRoles.Viewer, Permissions.MembersManage));
    }

    [Fact]
    public void Owner_And_Admin_Can_Manage_Menu_Inventory_And_Toggle_86()
    {
        Assert.True(RolePermissions.HasPermission(AppRoles.Owner, Permissions.MenuRead));
        Assert.True(RolePermissions.HasPermission(AppRoles.Owner, Permissions.MenuManage));
        Assert.True(RolePermissions.HasPermission(AppRoles.Owner, Permissions.MenuToggleAvailability));
        Assert.True(RolePermissions.HasPermission(AppRoles.Owner, Permissions.InventoryRead));
        Assert.True(RolePermissions.HasPermission(AppRoles.Owner, Permissions.InventoryManage));
        Assert.True(RolePermissions.HasPermission(AppRoles.Admin, Permissions.MenuRead));
        Assert.True(RolePermissions.HasPermission(AppRoles.Admin, Permissions.MenuManage));
        Assert.True(RolePermissions.HasPermission(AppRoles.Admin, Permissions.MenuToggleAvailability));
        Assert.True(RolePermissions.HasPermission(AppRoles.Admin, Permissions.InventoryRead));
        Assert.True(RolePermissions.HasPermission(AppRoles.Admin, Permissions.InventoryManage));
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
