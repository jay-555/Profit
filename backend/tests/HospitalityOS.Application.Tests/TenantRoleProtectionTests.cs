using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using Xunit;

namespace HospitalityOS.Application.Tests;

public class TenantRoleProtectionTests
{
    [Fact]
    public void Seeded_admin_permissions_can_be_edited()
    {
        TenantRoleProtection.EnsureCanEdit(Role("admin", true));
    }

    [Fact]
    public void Seeded_accountant_permissions_can_be_edited()
    {
        TenantRoleProtection.EnsureCanEdit(Role("accountant", true));
    }

    [Fact]
    public void Owner_role_cannot_be_edited()
    {
        var error = Assert.Throws<RoleMutationException>(() => TenantRoleProtection.EnsureCanEdit(Role(AppRoles.Owner, true)));
        Assert.Equal(403, error.Status);
        Assert.Equal("The owner role is protected.", error.Message);
    }

    [Fact]
    public void Seeded_roles_cannot_be_deleted()
    {
        var error = Assert.Throws<RoleMutationException>(() => TenantRoleProtection.EnsureCanDelete(Role("admin", true)));
        Assert.Equal(403, error.Status);
        Assert.Equal("Seeded roles are protected.", error.Message);
    }

    [Fact]
    public void Custom_roles_can_be_edited_and_deleted()
    {
        var role = Role("floor_captain", false);
        TenantRoleProtection.EnsureCanEdit(role);
        TenantRoleProtection.EnsureCanDelete(role);
    }

    private static TenantRole Role(string key, bool system) =>
        new(Guid.NewGuid(), key, key, system, ["tenant:read"], 0);
}
