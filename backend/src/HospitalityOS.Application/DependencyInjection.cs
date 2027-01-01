using HospitalityOS.Application.Abstractions.Admin;
using HospitalityOS.Application.Abstractions.Inventory;
using HospitalityOS.Application.Abstractions.Menu;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Services;
using Microsoft.Extensions.DependencyInjection;

namespace HospitalityOS.Application;

public static class DependencyInjection
{
    public static IServiceCollection AddApplication(this IServiceCollection services)
    {
        services.AddScoped<ITenantContext, TenantContext>();
        services.AddScoped<IOutletContext, OutletContext>();
        services.AddScoped<HospitalityOS.Application.Employees.EmployeeInvitationService>();
        services.AddScoped<HospitalityOS.Application.Employees.EmployeeInvitationDeliveryService>();
        services.AddScoped<ITenantMembershipService, TenantMembershipService>();
        services.AddScoped<IPlatformAdminService, PlatformAdminService>();
        services.AddScoped<IRestaurantSetupService, RestaurantSetupService>();
        services.AddScoped<PaymentPreferencesService>();
        services.AddScoped<HospitalityOS.Application.Billing.CashfreeOnboardingService>();
        services.AddScoped<HospitalityOS.Application.Billing.CashfreeOAuthService>();
        services.AddScoped<ReceiptPreferencesService>();
        services.AddScoped<IDiningSetupService, DiningSetupService>();

        services.AddScoped<IMenuService, MenuService>();
        services.AddScoped<IMenuExtrasService, MenuExtrasService>();
        services.AddScoped<IInventoryService, InventoryService>();

        return services;
    }
}
