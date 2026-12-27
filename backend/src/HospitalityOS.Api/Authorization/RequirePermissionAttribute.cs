using Microsoft.AspNetCore.Authorization;

namespace HospitalityOS.Api.Authorization;

/// <summary>
/// Declarative authorization attribute requiring a specific tenant permission.
/// </summary>
[AttributeUsage(AttributeTargets.Class | AttributeTargets.Method, AllowMultiple = true)]
public sealed class RequirePermissionAttribute : AuthorizeAttribute
{
    public RequirePermissionAttribute(string permission)
        : base(permission)
    {
    }

    /// <param name="permission">The permission that normally gives access.</param>
    /// <param name="orSetup">Also lets in anyone who can change restaurant setup, whose pages show these settings.</param>
    public RequirePermissionAttribute(string permission, bool orSetup)
        : base(orSetup ? OrSetup(permission) : permission)
    {
    }

    public static string OrSetup(string permission) => permission + "|setup";
}
