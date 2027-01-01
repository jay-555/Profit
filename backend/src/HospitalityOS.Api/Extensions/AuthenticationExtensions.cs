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

            // Register the future scoped endpoint policy while its keys remain reserved.
            // PermissionHandler rejects any requirement outside Permissions.All.
            options.AddPolicy("WtrScopedSessionOpen", policy =>
                policy.RequireAuthenticatedUser().AddRequirements(
                    new PermissionRequirement(Permissions.TablesRead),
                    new PermissionRequirement(Permissions.DiningOpenSession),
                    new PermissionRequirement(Permissions.DiningCustomerAttach)));

            options.AddPolicy("WtrScopedCustomerLookup", policy =>
                policy.RequireAuthenticatedUser().AddRequirements(
                    new PermissionRequirement(Permissions.TablesRead),
                    new PermissionRequirement(Permissions.DiningCustomerRead)));

            options.AddPolicy("WtrSessionSettlement", policy =>
                policy.RequireAuthenticatedUser().AddRequirements(
                    new PermissionRequirement(Permissions.BillingRead),
                    new PermissionRequirement(Permissions.BillingCheckout),
                    new PermissionRequirement(Permissions.PaymentsCollect),
                    new PermissionRequirement(Permissions.BillingSettle)));

            options.AddPolicy("WtrBillRequest", policy =>
                policy.RequireAuthenticatedUser().AddRequirements(
                    new PermissionRequirement(Permissions.TablesRead),
                    new PermissionRequirement(Permissions.OrdersRead),
                    new PermissionRequirement(Permissions.DiningPayableRead),
                    new PermissionRequirement(Permissions.DiningBillRequest)));

            options.AddPolicy("WtrSessionPayable", policy =>
                policy.RequireAuthenticatedUser().AddRequirements(
                    new PermissionRequirement(Permissions.TablesRead),
                    new PermissionRequirement(Permissions.OrdersRead),
                    new PermissionRequirement(Permissions.DiningPayableRead)));

            foreach (var permission in Permissions.All)
            {
                options.AddPolicy(permission, policy =>
                    policy.RequireAuthenticatedUser()
                          .AddRequirements(new PermissionRequirement(permission)));
                options.AddPolicy(RequirePermissionAttribute.OrSetup(permission), policy =>
                    policy.RequireAuthenticatedUser()
                          .AddRequirements(new PermissionRequirement(permission, orSetup: true)));
            }
        });

        return services;
    }
}
