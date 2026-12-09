using HospitalityOS.Api.Authorization;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;

namespace HospitalityOS.Api.Extensions;

/// <summary>
/// Registers tenant-aware, platform-admin, and RBAC permission authorization policies.
/// </summary>
public static class AuthenticationExtensions
{
    public static IServiceCollection AddApiAuthorization(this IServiceCollection services)
    {
        services.AddScoped<IAuthorizationHandler, TenantMemberHandler>();
        services.AddScoped<IAuthorizationHandler, PermissionHandler>();
        services.AddScoped<IAuthorizationHandler, PlatformAdminHandler>();
        services.AddSingleton<IAuthorizationMiddlewareResultHandler, ApiAuthorizationResultHandler>();

        services.AddAuthorization(options =>
        {
            options.AddPolicy(PolicyNames.RequireTenant, policy =>
                policy.RequireAuthenticatedUser()
                      .AddRequirements(new TenantMemberRequirement()));

            options.AddPolicy(PolicyNames.RequirePlatformAdmin, policy =>
                policy.RequireAuthenticatedUser()
                      .AddRequirements(new PlatformAdminRequirement()));

            foreach (var permission in Permissions.All)
            {
                options.AddPolicy(permission, policy =>
                    policy.RequireAuthenticatedUser()
                          .AddRequirements(new PermissionRequirement(permission)));
            }
        });

        return services;
    }
}
