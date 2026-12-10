using HospitalityOS.Api.Extensions;
using HospitalityOS.Api.Middleware;
using HospitalityOS.Application;
using HospitalityOS.Application.Migrations;
using HospitalityOS.Infrastructure;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.OpenApi.Models;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddControllers();
builder.Services.AddSingleton<HospitalityOS.Api.Authorization.CustomerLookupThrottle>();
builder.Services.AddSignalR(options => {
    options.EnableDetailedErrors = false;
    options.MaximumReceiveMessageSize = 4096;
});
builder.Services.AddScoped<HospitalityOS.Api.Realtime.LiveTableSubscriptionAccess>();
builder.Services.AddSingleton<HospitalityOS.Api.Realtime.LiveTableSubscriptions>();
builder.Services.AddScoped<HospitalityOS.Api.Realtime.LiveTableNotifier>();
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
    .AddFrontendCors(builder.Configuration);

var app = builder.Build();

if (builder.Configuration.GetValue("Database:AutoMigrate", app.Environment.IsDevelopment()))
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
app.UseRouting();
app.UseCors(CorsExtensions.FrontendPolicyName);
app.UseAuthentication();
app.UseMiddleware<TenantResolutionMiddleware>();
app.UseAuthorization();
app.UseMiddleware<OutletResolutionMiddleware>();
app.MapControllers();
app.MapHub<HospitalityOS.Api.Realtime.LiveTablesHub>("/hubs/live-tables", options =>
{
    options.CloseOnAuthenticationExpiration = true;
}).RequireAuthorization();

app.Run();

// Expose the entry point to the in-process HTTP integration test host.
public partial class Program { }
