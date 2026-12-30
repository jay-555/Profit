using HospitalityOS.Api.Extensions;
using HospitalityOS.Api.Authorization;
using Microsoft.AspNetCore.Authentication;
using System.Threading.RateLimiting;
using HospitalityOS.Api.Middleware;
using HospitalityOS.Application;
using HospitalityOS.Application.Migrations;
using HospitalityOS.Infrastructure;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.OpenApi.Models;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddHttpClient("Razorpay", client => client.Timeout = TimeSpan.FromSeconds(12));
builder.Services.AddDataProtection();
builder.Services.AddScoped<HospitalityOS.Api.Controllers.RazorpayAccess>();
builder.Services.AddScoped<HospitalityOS.Api.Controllers.RazorpayClient>();
builder.Services.AddHttpClient("CashfreePayments", client =>
{
    client.Timeout = TimeSpan.FromSeconds(12);
}).ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler { AllowAutoRedirect = false })
  .RedactLoggedHeaders(_ => true);
builder.Services.AddScoped<HospitalityOS.Api.Controllers.CashfreeGateway>();
builder.Services.AddScoped<HospitalityOS.Api.Controllers.IPaymentGateway>(sp => sp.GetRequiredService<HospitalityOS.Api.Controllers.RazorpayClient>());
builder.Services.AddScoped<HospitalityOS.Api.Controllers.IPaymentGateway>(sp => sp.GetRequiredService<HospitalityOS.Api.Controllers.CashfreeGateway>());
builder.Services.AddScoped<HospitalityOS.Api.Controllers.PaymentGateways>();
builder.Services.AddHostedService<HospitalityOS.Api.Controllers.CashfreeRecoveryWorker>();
builder.Services.AddHostedService<HospitalityOS.Api.Controllers.PaymentRecoveryWorker>();
builder.Services.AddHostedService<HospitalityOS.Api.Services.AuditSealWorker>();
builder.Services.AddHostedService<HospitalityOS.Api.Services.StockReturnWorker>();
builder.Services.AddHostedService<HospitalityOS.Api.Services.NotificationWorker>();
var databaseConnection = builder.Configuration.GetConnectionString("DefaultConnection");
if (!string.IsNullOrWhiteSpace(databaseConnection)
    && databaseConnection.IndexOf("Maximum Pool Size", StringComparison.OrdinalIgnoreCase) < 0
    && databaseConnection.IndexOf("MaxPoolSize", StringComparison.OrdinalIgnoreCase) < 0)
{
    builder.Configuration["ConnectionStrings:DefaultConnection"] =
        databaseConnection + ";Maximum Pool Size=8;Timeout=15;Connection Idle Lifetime=20";
}

builder.Services.AddControllers();
builder.Services.AddAuthentication().AddScheme<AuthenticationSchemeOptions,StaffPinHandler>(StaffPinHandler.NameKey,_=>{});
builder.Services.PostConfigure<JwtBearerOptions>(JwtBearerDefaults.AuthenticationScheme, options =>
    options.ForwardDefaultSelector = http => StaffPinHandler.Bearer(http).StartsWith("Bearer pin_",StringComparison.Ordinal)
        ? StaffPinHandler.NameKey : null);
builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode=429;
    options.AddPolicy("pin", http => RateLimitPartition.GetFixedWindowLimiter(
        http.Connection.RemoteIpAddress?.ToString() ?? "unknown",
        _ => new FixedWindowRateLimiterOptions { PermitLimit=30, Window=TimeSpan.FromMinutes(1) }));
    options.AddPolicy(GuestRateLimits.Read, http => GuestRateLimits.PerTable(http, permitsPerMinute: 120));
    options.AddPolicy(GuestRateLimits.Order, http => GuestRateLimits.PerTable(http, permitsPerMinute: 10));
});
builder.Services.AddSingleton<HospitalityOS.Api.Authorization.CustomerLookupThrottle>();
builder.Services.AddSignalR(options => {
    options.EnableDetailedErrors = false;
    options.MaximumReceiveMessageSize = 4096;
});
builder.Services.AddScoped<HospitalityOS.Api.Realtime.LiveTableSubscriptionAccess>();
builder.Services.AddSingleton<HospitalityOS.Api.Realtime.LiveTableSubscriptions>();
builder.Services.AddScoped<HospitalityOS.Api.Realtime.LiveTableNotifier>();
builder.Services.AddSingleton<HospitalityOS.Api.Realtime.LiveTableNotificationQueue>();
builder.Services.AddScoped<HospitalityOS.Api.Realtime.LiveTableNotificationSender>();
builder.Services.AddHostedService<HospitalityOS.Api.Realtime.LiveTableNotificationWorker>();
builder.Services.AddSingleton<HospitalityOS.Api.Authorization.PinHasher>();
builder.Services.AddScoped<HospitalityOS.Application.Abstractions.Tenancy.IApprovalPinVerifier,HospitalityOS.Api.Authorization.ApprovalPinVerifier>();
builder.Services.PostConfigure<JwtBearerOptions>(
    JwtBearerDefaults.AuthenticationScheme, options =>
{
    var events = options.Events ??= new JwtBearerEvents();
    var previous = events.OnMessageReceived;
    events.OnMessageReceived = async context =>
    {
        await previous(context);
        if (context.Result is not null || !string.IsNullOrEmpty(context.Token)) return;
        if (context.HttpContext.Request.Path.Equals(new PathString("/hubs/live-tables")) &&
            !context.Request.Headers.ContainsKey("Authorization") &&
            context.Request.Query.TryGetValue("access_token", out var token) && token.Count == 1)
            context.Token = token[0];
    };
});
builder.Services.AddMemoryCache();
builder.Services.AddSingleton<HospitalityOS.Api.Authorization.SignOutCutoff>();
builder.Services.PostConfigure<JwtBearerOptions>(JwtBearerDefaults.AuthenticationScheme, options =>
{
    var events = options.Events ??= new JwtBearerEvents();
    var previous = events.OnTokenValidated;
    events.OnTokenValidated = async context =>
    {
        await previous(context);
        if (context.Result is not null) return;
        if (Guid.TryParse(context.Principal?.FindFirst("sub")?.Value, out var user) &&
            long.TryParse(context.Principal?.FindFirst("iat")?.Value, out var issuedAt) &&
            await context.HttpContext.RequestServices.GetRequiredService<HospitalityOS.Api.Authorization.SignOutCutoff>()
                .IsRevokedAsync(user, issuedAt, context.HttpContext.RequestAborted))
            context.Fail("Signed out everywhere");
    };
});
builder.Services.AddExceptionHandler<ApiExceptionHandler>();
builder.Services.AddProblemDetails(options =>
{
    options.CustomizeProblemDetails = ctx =>
    {
        ctx.ProblemDetails.Extensions.TryAdd("traceId", System.Diagnostics.Activity.Current?.Id ?? ctx.HttpContext.TraceIdentifier);
    };
});

builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(options =>
{
    options.AddSecurityDefinition("Bearer", new OpenApiSecurityScheme
    {
        Name = "Authorization",
        Type = SecuritySchemeType.Http,
        Scheme = "bearer",
        BearerFormat = "JWT",
        In = ParameterLocation.Header,
        Description = "Enter the Supabase access token."
    });

    options.AddSecurityRequirement(new OpenApiSecurityRequirement
    {
        {
            new OpenApiSecurityScheme
            {
                Reference = new OpenApiReference
                {
                    Type = ReferenceType.SecurityScheme,
                    Id = "Bearer"
                }
            },
            Array.Empty<string>()
        }
    });
});

builder.Services
    .AddApplication()
    .AddInfrastructure(builder.Configuration)
    .AddApiAuthorization()
    .AddFrontendCors(builder.Configuration)
    .AddHostedApp();

var app = builder.Build();
// Made now, so a secret that is too short stops the release instead of the first sign-in.
app.Services.GetRequiredService<HospitalityOS.Api.Authorization.PinHasher>();

if (builder.Configuration.GetValue("Database:AutoMigrate", false))
{
    var connectionString = builder.Configuration.GetConnectionString("DefaultConnection");
    if (string.IsNullOrWhiteSpace(connectionString))
    {
        throw new InvalidOperationException(
            "Database:AutoMigrate is on, but ConnectionStrings:DefaultConnection is empty. Set it with dotnet user-secrets.");
    }

    var migrationsDirectory = MigrationPlan.FindMigrationsDirectory(app.Environment.ContentRootPath)
        ?? throw new InvalidOperationException(
            "Could not find supabase/migrations by walking up from the API project.");

    await new NpgsqlDatabaseMigrator(connectionString, app.Logger).ApplyAsync(
        migrationsDirectory,
        builder.Configuration["Database:BaselineVersion"]);
}

app.UseExceptionHandler();

if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI();
}

app.UseHttpsRedirection();
app.UseHostedAppFiles();
app.UseRouting();
app.UseCors(CorsExtensions.FrontendPolicyName);
app.UseRateLimiter();
app.UseAuthentication();
// A valid staff session outside its assigned scope must not trigger a client sign-out.
app.Use(async (context,next) =>
{
    if (context.Items.ContainsKey(StaffPinHandler.ScopeDenied))
    {
        await Results.Problem(statusCode:403, detail:"Choose an assigned restaurant and outlet.").ExecuteAsync(context);
        return;
    }
    await next(context);
});
// The database's activity log asks who is behind a change.
app.Use(async (context,next) =>
{
    ActingUser.Set(context.RequestServices.GetRequiredService<HospitalityOS.Application.Abstractions.Authentication.ICurrentUserService>().UserId);
    await next(context);
});
app.UseMiddleware<TenantResolutionMiddleware>();
app.UseMiddleware<OutletResolutionMiddleware>();
app.UseAuthorization();
app.Use(async (context,next) =>
{
    await next(context);
    if (context.Response.StatusCode is <200 or >=300 || HttpMethods.IsGet(context.Request.Method)) return;
    var path=context.Request.Path;
    if (!path.StartsWithSegments("/api/tenants/current/members") &&
        !path.StartsWithSegments("/api/tenants/current/roles") &&
        !path.StartsWithSegments("/api/tenants/current/outlets") && !path.StartsWithSegments("/api/staff-pin") && !path.StartsWithSegments("/api/tills")) return;
    var tenant=context.RequestServices.GetRequiredService<HospitalityOS.Application.Abstractions.Tenancy.ITenantContext>();
    if (tenant.TenantId is Guid id)
        await context.RequestServices.GetRequiredService<HospitalityOS.Api.Realtime.LiveTableNotifier>().RefreshAccessAsync(id);
});
app.MapControllers();
app.MapHostedApp();
app.MapHub<HospitalityOS.Api.Realtime.LiveTablesHub>("/hubs/live-tables", options =>
{
    options.CloseOnAuthenticationExpiration = true;
}).RequireAuthorization();

app.Run();

// Expose the entry point to the in-process HTTP integration test host.
public partial class Program { }
