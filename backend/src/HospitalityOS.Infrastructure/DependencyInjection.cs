using HospitalityOS.Application.Billing;
using System.Text;
using HospitalityOS.Application.Abstractions.Admin;
using HospitalityOS.Application.Abstractions.Audit;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Inventory;
using HospitalityOS.Application.Abstractions.Menu;
using HospitalityOS.Application.Abstractions.Channels;
using HospitalityOS.Application.Abstractions.Reports;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Infrastructure.Channels;
using HospitalityOS.Infrastructure.Authentication;
using HospitalityOS.Infrastructure.Options;
using HospitalityOS.Infrastructure.Payments;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.IdentityModel.Tokens;

namespace HospitalityOS.Infrastructure;

public static class DependencyInjection
{
    public static IServiceCollection AddInfrastructure(
        this IServiceCollection services,
        IConfiguration configuration)
    {
        services.AddHttpContextAccessor();
        services.AddSingleton<IDbConnectionFactory, NpgsqlDbConnectionFactory>();
        services.AddScoped<ICurrentUserService, CurrentUserService>();
        services.AddScoped<TenantMembershipRepository>();
        services.AddScoped<HospitalityOS.Application.Employees.IEmployeeDetailsRepository>(sp=>sp.GetRequiredService<TenantMembershipRepository>());
        services.AddScoped<HospitalityOS.Application.Employees.IEmployeeInvitationLifecycleRepository>(sp=>sp.GetRequiredService<TenantMembershipRepository>());
        services.AddScoped<HospitalityOS.Application.Employees.IEmployeeInvitationAcceptanceRepository>(sp=>sp.GetRequiredService<TenantMembershipRepository>());
        services.AddScoped<HospitalityOS.Application.Employees.IEmployeeInvitationDeliveryRepository>(sp=>sp.GetRequiredService<TenantMembershipRepository>());
        services.AddHttpClient<HospitalityOS.Application.Employees.IEmployeeInvitationProvider, SupabaseEmployeeInvitationProvider>()
            .ConfigurePrimaryHttpMessageHandler(()=>new HttpClientHandler { AllowAutoRedirect=false });
        services.AddScoped<HospitalityOS.Application.Employees.IEmployeeInvitationRepository>(sp => sp.GetRequiredService<TenantMembershipRepository>());
        services.AddScoped<ITenantMembershipRepository>(sp => sp.GetRequiredService<TenantMembershipRepository>());
        services.AddScoped<ITenantRoleRepository>(sp => sp.GetRequiredService<TenantMembershipRepository>());
        services.AddScoped<StaffOutletAssignments>();
        services.AddScoped<IStaffOutletAssignments>(sp => sp.GetRequiredService<StaffOutletAssignments>());
        services.AddScoped<IStaffOutletRoleService>(sp => sp.GetRequiredService<StaffOutletAssignments>());
        services.AddScoped<IPlatformAdminRepository, PlatformAdminRepository>();
        services.AddScoped<IRestaurantSetupRepository, RestaurantSetupRepository>();
        services.AddScoped<IPaymentPreferencesRepository, PaymentPreferencesRepository>();
        services.AddScoped<IBillingRulesRepository, BillingRulesRepository>();
        services.AddScoped<ILoyaltyRulesRepository, LoyaltyRulesRepository>();
        services.AddScoped<IReceiptPreferencesRepository, ReceiptPreferencesRepository>();
        services.AddScoped<HospitalityOS.Application.Abstractions.Menu.IOutletFavouritesRepository, OutletFavouritesRepository>();
        services.AddScoped<HospitalityOS.Application.Abstractions.Tenancy.ITableQrRepository, TableQrRepository>();
        services.AddScoped<HospitalityOS.Application.Abstractions.Tenancy.IGuestOrderRepository, GuestOrderRepository>();
        services.AddScoped<IOutletCouponRepository, OutletCouponRepository>();
        services.AddScoped<IDiningSetupRepository, DiningSetupRepository>();
        services.AddScoped<ILiveDiningRepository, LiveDiningRepository>();
        services.AddScoped<ICustomerRepository, CustomerRepository>();
        services.AddScoped<IOrderRepository, OrderRepository>();
        services.AddScoped<IDiningTicketRepository, OrderRepository>();
        services.AddScoped<IGuestOrderDeskRepository, OrderRepository>();
        services.AddScoped<IKotRepository, KotRepository>();
        services.AddScoped<BillingRepository>();
        services.AddScoped<ISessionSettlementRepository>(sp => sp.GetRequiredService<BillingRepository>());
        services.AddScoped<IComplimentaryBills>(sp => sp.GetRequiredService<BillingRepository>());
        services.AddScoped<ISalesReturns>(sp => sp.GetRequiredService<BillingRepository>());
        services.AddScoped<IDuesRepository>(sp => sp.GetRequiredService<BillingRepository>());
        services.AddScoped<ISessionCheckout>(sp => sp.GetRequiredService<BillingRepository>());
        services.AddScoped<ISessionBillRequests>(sp => sp.GetRequiredService<BillingRepository>());
        services.AddScoped<ISessionBillQuotes>(sp => sp.GetRequiredService<BillingRepository>());
        services.AddScoped<ISessionPayableRepository>(sp => sp.GetRequiredService<BillingRepository>());
        services.AddScoped<IBillingRepository>(sp => sp.GetRequiredService<BillingRepository>());
        services.AddScoped<IBillPaymentRepository>(sp => sp.GetRequiredService<BillingRepository>());
        services.AddScoped<IBillReceiptRepository>(sp => sp.GetRequiredService<BillingRepository>());
        services.AddScoped<IOrderSettlementRepository>(sp => sp.GetRequiredService<BillingRepository>());
        services.AddScoped<IOutletTaxPolicyRepository, OutletTaxPolicyRepository>();
        services.AddScoped<IDashboardSummaryRepository, DashboardSummaryRepository>();
        services.AddScoped<IFinancialCorrectionRepository, FinancialCorrectionRepository>();
        services.AddScoped<IKotPrintRepository, KotPrintRepository>();
        services.AddScoped<IShiftCloseRepository, ShiftCloseRepository>();
        services.AddScoped<ISalesReportsRepository, SalesReportsRepository>();
        services.AddScoped<IChannelAdapter, SimulatedChannelAdapter>();
        services.AddScoped<IChannelOrderRepository, ChannelOrderRepository>();
        services.AddScoped<IOutletVariantRepository, OutletVariantRepository>();
        services.AddScoped<IOutletModifierRepository, OutletModifierRepository>();
        services.AddScoped<IMenuRepository, MenuRepository>();
        services.AddScoped<IMenuExtrasRepository, MenuExtrasRepository>();
        services.AddScoped<IMenuPhotoRepository, MenuUpkeepRepository>();
        services.AddScoped<IStockReturns, MenuUpkeepRepository>();
        services.AddScoped<IAuditLogRepository, AuditLogRepository>();
        services.AddScoped<HospitalityOS.Application.Abstractions.Notifications.INotificationRepository, NotificationRepository>();
        services.Configure<SealCopyOptions>(configuration.GetSection(SealCopyOptions.SectionName));
        services.AddSingleton<ISealCopies, S3SealCopies>();
        services.AddScoped<IAuditSeals, AuditSeals>();
        services.AddScoped<IInventoryRepository, InventoryRepository>();
        services.AddScoped<ISupplyRepository, SupplyRepository>();
        services.AddScoped<ICashfreeOnboardingRepository, CashfreeOnboardingRepository>();
        services.AddScoped<ICashfreeOAuthRepository, CashfreeOAuthRepository>();
        services.AddSingleton<ICashfreeGrantProtector, CashfreeGrantProtector>();
        services.Configure<CashfreePartnerOptions>(configuration.GetSection(CashfreePartnerOptions.SectionName));
        services.AddHttpClient<ICashfreePartnerClient, CashfreePartnerClient>(client =>
        {
            client.BaseAddress = new Uri(CashfreePartnerOptions.SandboxBaseUrl, UriKind.Absolute);
            client.Timeout = TimeSpan.FromSeconds(15);
        });
        services.AddHttpClient<ICashfreeOAuthClient, CashfreeOAuthClient>(client =>
        {
            client.BaseAddress = new Uri(CashfreePartnerOptions.SandboxBaseUrl, UriKind.Absolute);
            client.Timeout = TimeSpan.FromSeconds(15);
        });
        services.AddHttpClient<ISupabaseAuthAdminClient, SupabaseAuthAdminClient>();

        var supabaseOptions = configuration
            .GetSection(SupabaseOptions.SectionName)
            .Get<SupabaseOptions>() ?? new SupabaseOptions();

        services.Configure<SupabaseOptions>(
            configuration.GetSection(SupabaseOptions.SectionName));

        if (string.IsNullOrWhiteSpace(supabaseOptions.Url))
        {
            throw new InvalidOperationException(
                "Supabase:Url must be configured in appsettings or environment variables.");
        }

        var issuer = $"{supabaseOptions.Url.TrimEnd('/')}/auth/v1";

        services
            .AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
            .AddJwtBearer(options =>
            {
                options.MapInboundClaims = false;

                if (!string.IsNullOrWhiteSpace(supabaseOptions.JwtSecret))
                {
                    options.TokenValidationParameters = new TokenValidationParameters
                    {
                        ValidateIssuer = true,
                        ValidIssuer = issuer,
                        ValidateAudience = true,
                        ValidAudience = supabaseOptions.Audience,
                        ValidateLifetime = true,
                        ClockSkew = TimeSpan.FromMinutes(1),
                        ValidateIssuerSigningKey = true,
                        IssuerSigningKey = new SymmetricSecurityKey(
                            Encoding.UTF8.GetBytes(supabaseOptions.JwtSecret))
                    };
                }
                else
                {
                    options.Authority = issuer;
                    options.TokenValidationParameters = new TokenValidationParameters
                    {
                        ValidateIssuer = true,
                        ValidIssuer = issuer,
                        ValidateAudience = true,
                        ValidAudience = supabaseOptions.Audience,
                        ValidateLifetime = true,
                        ClockSkew = TimeSpan.FromMinutes(1)
                    };
                }
            });

        return services;
    }
}
