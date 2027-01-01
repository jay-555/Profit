using HospitalityOS.Domain.Constants;

namespace HospitalityOS.Application.Abstractions.Tenancy;

public static class TenantRoleProtection
{
    public static void EnsureCanEdit(TenantRole role)
    {
        if (role.IsSystem && string.Equals(role.Key, AppRoles.Owner, StringComparison.OrdinalIgnoreCase))
            throw new RoleMutationException(403, "The owner role is protected.");
    }

    public static void EnsureCanDelete(TenantRole role)
    {
        if (role.IsSystem)
            throw new RoleMutationException(403, "Seeded roles are protected.");
    }
}
