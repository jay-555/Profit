using Microsoft.AspNetCore.Authorization;

namespace HospitalityOS.Api.Authorization;

/// <summary>
/// Requires an active tenant context whose membership role grants the specified permission.
/// </summary>
public sealed class PermissionRequirement : IAuthorizationRequirement
{
    public PermissionRequirement(string permission)
    {
        Permission = permission;
    }

    public string Permission { get; }
}
