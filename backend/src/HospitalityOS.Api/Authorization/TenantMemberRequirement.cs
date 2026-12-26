using Microsoft.AspNetCore.Authorization;

namespace HospitalityOS.Api.Authorization;

public static class PolicyNames
{
    public const string RequireTenant = "RequireTenant";
    public const string RequirePlatformAdmin = "RequirePlatformAdmin";
}

/// <summary>
/// Requires a validated active tenant context for the current request.
/// </summary>
public sealed class TenantMemberRequirement : IAuthorizationRequirement;
