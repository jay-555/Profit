using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace HospitalityOS.Api.Controllers;

/// <summary>QR ordering setup for the selected outlet: the on/off switch and the code of each table.</summary>
[ApiController]
[Authorize(Policy = PolicyNames.RequireTenant)]
[RequireOutlet]
[RequirePermission(Permissions.TenantManage)]
[Route("api/tenants/current/dining/qr")]
public sealed class TableQrController(
    ITableQrRepository repository, ITenantContext tenant, IOutletContext outlet, ICurrentUserService user) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> Get(CancellationToken ct)
    {
        if (Scope() is not var (tenantId, outletId, _)) return Forbid();
        return await CurrentAsync(tenantId, outletId, ct);
    }

    [HttpPut]
    public async Task<IActionResult> SetEnabled(SetQrOrderingRequest request, CancellationToken ct)
    {
        if (Scope() is not var (tenantId, outletId, userId)) return Forbid();
        if (request.Enabled is not bool enabled) return Problem(statusCode: 400, detail: "Choose whether QR ordering is on or off.");
        return await ResultAsync(await repository.SetEnabledAsync(tenantId, outletId, userId, enabled, ct), tenantId, outletId, ct);
    }

    /// <summary>Creates codes for tables that have none. Safe to repeat.</summary>
    [HttpPost("codes")]
    public async Task<IActionResult> CreateMissingCodes(CancellationToken ct)
    {
        if (Scope() is not var (tenantId, outletId, userId)) return Forbid();
        return await ResultAsync(await repository.CreateMissingCodesAsync(tenantId, outletId, userId, ct), tenantId, outletId, ct);
    }

    [HttpPost("tables/{tableId:guid}/replace")]
    public async Task<IActionResult> ReplaceCode(Guid tableId, CancellationToken ct)
    {
        if (Scope() is not var (tenantId, outletId, userId)) return Forbid();
        return await ResultAsync(await repository.ReplaceCodeAsync(tenantId, outletId, tableId, userId, ct), tenantId, outletId, ct);
    }

    private (Guid Tenant, Guid Outlet, Guid User)? Scope() =>
        tenant.TenantId is Guid t && outlet.OutletId is Guid o && user.UserId is Guid u ? (t, o, u) : null;

    private async Task<IActionResult> ResultAsync(TableQrWriteResult result, Guid tenantId, Guid outletId, CancellationToken ct) => result switch
    {
        TableQrWriteResult.Saved => await CurrentAsync(tenantId, outletId, ct),
        TableQrWriteResult.UnknownTable => Problem(statusCode: 404, detail: "This table was not found. Refresh and try again."),
        TableQrWriteResult.OutletMissing => Problem(statusCode: 404, detail: "This outlet was not found or is not active."),
        _ => Problem(statusCode: 503, detail: "QR ordering needs a database update.")
    };

    private async Task<IActionResult> CurrentAsync(Guid tenantId, Guid outletId, CancellationToken ct)
    {
        Response.Headers.CacheControl = "no-store";
        return Ok(await repository.GetAsync(tenantId, outletId, ct));
    }
}

public sealed record SetQrOrderingRequest(bool? Enabled);
