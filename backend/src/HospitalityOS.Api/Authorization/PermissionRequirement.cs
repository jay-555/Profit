using Microsoft.AspNetCore.Authorization;

namespace HospitalityOS.Api.Authorization;

/// <summary>
/// Requires an active tenant context whose membership role grants the specified permission.
/// </summary>
public sealed class PermissionRequirement : IAuthorizationRequirement
{
    public PermissionRequirement(string permission, bool orSetup = false)
    {
        Permission = permission;
        OrSetup = orSetup;
    }

    public string Permission { get; }

    /// <summary>Being able to change restaurant setup is enough as well.</summary>
    public bool OrSetup { get; }
}
