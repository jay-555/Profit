using HospitalityOS.Application.Abstractions.Tenancy;
using Microsoft.AspNetCore.Authorization;

namespace HospitalityOS.Api.Authorization;

public sealed class TenantMemberHandler : AuthorizationHandler<TenantMemberRequirement>
{
    private readonly ITenantContext _tenantContext;

    public TenantMemberHandler(ITenantContext tenantContext)
    {
        _tenantContext = tenantContext;
    }

    protected override Task HandleRequirementAsync(
        AuthorizationHandlerContext context,
        TenantMemberRequirement requirement)
    {
        if (context.User.Identities.Any(identity => identity.IsAuthenticated) && _tenantContext.HasTenant)
        {
            context.Succeed(requirement);
        }

        return Task.CompletedTask;
    }
}
