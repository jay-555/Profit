using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Audit;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Npgsql;

namespace HospitalityOS.Api.Controllers;

/// <summary>Who did what and when: one restaurant's own log, and every restaurant's for the Super Admin. Nothing here can change an entry.</summary>
[ApiController]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class AuditLogController(IAuditLogRepository log, IAuditSeals seals, ITenantContext tenant, ICurrentUserService user) : ControllerBase
{
    private static readonly string[] Categories = ["sign_in", "team", "customers", "menu", "settings", "money", "orders", "platform", "log"];

    // More than this is slow to open in a spreadsheet and heavy to load on a phone.
    private const int MaxExport = 20_000;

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

    /// <summary>Every matching entry, for a file. A POST because each download is itself recorded.</summary>
    [HttpPost("api/tenants/current/audit-log/export"), Authorize(Policy = PolicyNames.RequireTenant)]
    public Task<IActionResult> RestaurantExport([FromQuery] Filters filters, CancellationToken ct) =>
        ForRestaurant(scope => Export(scope, filters, null, ct), ct, toExport: true);

    [HttpPost("api/tenants/current/audit-log/check"), Authorize(Policy = PolicyNames.RequireTenant)]
    public Task<IActionResult> RestaurantCheck(CancellationToken ct) =>
        ForRestaurant(scope => Check(scope, null, ct), ct);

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

    [HttpPost("api/admin/audit-log/export"), Authorize(Policy = PolicyNames.RequirePlatformAdmin)]
    public Task<IActionResult> PlatformExport([FromQuery] Filters filters, [FromQuery] Guid? tenantId, CancellationToken ct) =>
        Guard(() => Export(AuditScope.Platform, filters, tenantId, ct));

    [HttpPost("api/admin/audit-log/check"), Authorize(Policy = PolicyNames.RequirePlatformAdmin)]
    public Task<IActionResult> PlatformCheck([FromQuery] Guid? tenantId, CancellationToken ct) =>
        Guard(() => Check(AuditScope.Platform, tenantId, ct));

    private Task<IActionResult> ForRestaurant(Func<AuditScope, Task<IActionResult>> read, CancellationToken ct, bool toExport = false) =>
        Guard(async () =>
        {
            if (tenant.TenantId is not Guid restaurant || user.UserId is not Guid actor) return Forbid();
            return await log.RestaurantScopeAsync(restaurant, actor, toExport, ct) is { } scope ? await read(scope) : Forbid();
        });

    private Task<IActionResult> Search(AuditScope scope, Filters filters, Guid? tenantId, CancellationToken ct) =>
        WithQuery(filters, tenantId, async query => Ok(await log.SearchAsync(scope, query, ct)));

    private Task<IActionResult> People(AuditScope scope, Filters filters, Guid? tenantId, CancellationToken ct) =>
        WithQuery(filters, tenantId, async query => Ok(await log.PeopleAsync(scope, query, ct)));

    private Task<IActionResult> Export(AuditScope scope, Filters filters, Guid? tenantId, CancellationToken ct) =>
        WithQuery(filters, tenantId, async query =>
        {
            if (user.UserId is not Guid actor) return Forbid();
            query = query with { Cursor = null, Limit = MaxExport };
            var page = await log.SearchAsync(scope, query, ct);
            // Cutting it short would hand over a file that looks complete.
            if (page.Next is not null)
                return Problem(statusCode: 413, detail: "More than 20,000 entries match. Choose fewer days, or one outlet or type, and export again.");
            await log.RecordLogExportedAsync(scope, actor, query, page.Entries.Count, ct);
            return Ok(page.Entries);
        });

    private async Task<IActionResult> Check(AuditScope scope, Guid? tenantId, CancellationToken ct) =>
        user.UserId is Guid actor ? Ok(await seals.CheckAsync(scope, tenantId, actor, ct)) : Forbid();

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
            return Problem(statusCode: 409, detail: "Run the latest activity log database script first, then try again.");
        }
    }
}
