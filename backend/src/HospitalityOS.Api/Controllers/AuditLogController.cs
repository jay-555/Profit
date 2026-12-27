using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Audit;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Npgsql;

namespace HospitalityOS.Api.Controllers;

/// <summary>Who did what and when: one restaurant's own log, and every restaurant's for the Super Admin. Read only.</summary>
[ApiController]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class AuditLogController(IAuditLogRepository log, ITenantContext tenant, ICurrentUserService user) : ControllerBase
{
    private static readonly string[] Categories = ["sign_in", "team", "customers", "menu", "settings", "money", "orders", "platform", "log"];

    public sealed class Filters
    {
        public DateOnly? From { get; set; }
        public DateOnly? To { get; set; }
        public Guid? OutletId { get; set; }
        public Guid? PersonId { get; set; }
        public string? Category { get; set; }
        public string? Search { get; set; }
        public string? Cursor { get; set; }
        public int Limit { get; set; } = 50;
    }

    // The repository checks audit:read, because the answer also decides which outlets are shown.
    [HttpGet("api/tenants/current/audit-log"), Authorize(Policy = PolicyNames.RequireTenant)]
    public Task<IActionResult> Restaurant([FromQuery] Filters filters, CancellationToken ct) =>
        ForRestaurant(scope => Search(scope, filters, null, ct), ct);

    [HttpGet("api/tenants/current/audit-log/people"), Authorize(Policy = PolicyNames.RequireTenant)]
    public Task<IActionResult> RestaurantPeople([FromQuery] Filters filters, CancellationToken ct) =>
        ForRestaurant(scope => People(scope, filters, null, ct), ct);

    [HttpGet("api/tenants/current/audit-log/filters"), Authorize(Policy = PolicyNames.RequireTenant)]
    public Task<IActionResult> RestaurantFilters(CancellationToken ct) =>
        ForRestaurant(async scope => Ok(await log.FilterOptionsAsync(scope, null, ct)), ct);

    [HttpGet("api/admin/audit-log"), Authorize(Policy = PolicyNames.RequirePlatformAdmin)]
    public Task<IActionResult> Platform([FromQuery] Filters filters, [FromQuery] Guid? tenantId, CancellationToken ct) =>
        Guard(async () =>
        {
            if (user.UserId is not Guid actor) return Forbid();
            // First, so nobody reads a restaurant's log without leaving a trace in it.
            await log.RecordLogViewedAsync(actor, tenantId, ct);
            return await Search(AuditScope.Platform, filters, tenantId, ct);
        });

    [HttpGet("api/admin/audit-log/people"), Authorize(Policy = PolicyNames.RequirePlatformAdmin)]
    public Task<IActionResult> PlatformPeople([FromQuery] Filters filters, [FromQuery] Guid? tenantId, CancellationToken ct) =>
        Guard(async () =>
        {
            if (user.UserId is not Guid actor) return Forbid();
            await log.RecordLogViewedAsync(actor, tenantId, ct);
            return await People(AuditScope.Platform, filters, tenantId, ct);
        });

    [HttpGet("api/admin/audit-log/filters"), Authorize(Policy = PolicyNames.RequirePlatformAdmin)]
    public Task<IActionResult> PlatformFilters([FromQuery] Guid? tenantId, CancellationToken ct) =>
        Guard(async () => Ok(await log.FilterOptionsAsync(AuditScope.Platform, tenantId, ct)));

    private Task<IActionResult> ForRestaurant(Func<AuditScope, Task<IActionResult>> read, CancellationToken ct) =>
        Guard(async () =>
        {
            if (tenant.TenantId is not Guid restaurant || user.UserId is not Guid actor) return Forbid();
            return await log.RestaurantScopeAsync(restaurant, actor, ct) is { } scope ? await read(scope) : Forbid();
        });

    private Task<IActionResult> Search(AuditScope scope, Filters filters, Guid? tenantId, CancellationToken ct) =>
        WithQuery(filters, tenantId, async query => Ok(await log.SearchAsync(scope, query, ct)));

    private Task<IActionResult> People(AuditScope scope, Filters filters, Guid? tenantId, CancellationToken ct) =>
        WithQuery(filters, tenantId, async query => Ok(await log.PeopleAsync(scope, query, ct)));

    private async Task<IActionResult> WithQuery(Filters filters, Guid? tenantId, Func<AuditQuery, Task<IActionResult>> read)
    {
        var today = DateOnly.FromDateTime(DateTime.UtcNow.AddMinutes(330));
        var to = filters.To ?? today;
        var from = filters.From ?? to.AddDays(-6);
        if (from > to) return Problem(statusCode: 400, detail: "Choose a start date before the end date.");
        if (from.Year < 2000 || to.Year > 2999) return Problem(statusCode: 400, detail: "Choose dates after the year 2000.");
        if (filters.Category is not null && !Categories.Contains(filters.Category))
            return Problem(statusCode: 400, detail: "Choose a type from the list.");
        if (filters.Search?.Length > 100) return Problem(statusCode: 400, detail: "Search for 100 characters or fewer.");
        return await read(new AuditQuery(from, to, tenantId, filters.OutletId, filters.PersonId,
            filters.Category, filters.Search, filters.Cursor, Math.Clamp(filters.Limit, 1, 100)));
    }

    private async Task<IActionResult> Guard(Func<Task<IActionResult>> read)
    {
        try
        {
            return await read();
        }
        catch (PostgresException error) when (error.SqlState is PostgresErrorCodes.UndefinedTable or PostgresErrorCodes.UndefinedFunction)
        {
            return Problem(statusCode: 409, detail: "Run the activity log database script first, then try again.");
        }
    }
}
