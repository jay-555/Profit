using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Authorization;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;

namespace HospitalityOS.Api.Authorization;

public sealed class PermissionHandler : AuthorizationHandler<PermissionRequirement>
{
    private readonly ITenantContext _tenantContext;

    public PermissionHandler(ITenantContext tenantContext)
    {
        _tenantContext = tenantContext;
    }

    protected override Task HandleRequirementAsync(
        AuthorizationHandlerContext context,
        PermissionRequirement requirement)
    {
        if (context.User.Identities.Any(identity => identity.IsAuthenticated) &&
            _tenantContext.HasTenant &&
            Permissions.All.Contains(requirement.Permission) &&
            (_tenantContext.EffectivePermissions?.Contains(requirement.Permission) ??
                RolePermissions.HasPermission(_tenantContext.MembershipRole, requirement.Permission)))
        {
            context.Succeed(requirement);
        }

        return Task.CompletedTask;
    }
}
