using Microsoft.AspNetCore.Authorization;

namespace HospitalityOS.Api.Authorization;

/// <summary>
/// Requires the authenticated user to be registered as a platform super-admin.
/// </summary>
public sealed class PlatformAdminRequirement : IAuthorizationRequirement;
