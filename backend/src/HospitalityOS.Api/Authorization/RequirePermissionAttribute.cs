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
}
