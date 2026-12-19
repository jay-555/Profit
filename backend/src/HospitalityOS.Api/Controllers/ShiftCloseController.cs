using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace HospitalityOS.Api.Controllers;

[ApiController, Authorize(Policy = PolicyNames.RequireTenant), RequireOutlet(AllowAssigned = true), RequirePermission(Permissions.BillingRead)]
[Route("api/tenants/current/reports/shift-close")]
public sealed class ShiftCloseController(IShiftCloseRepository reports, ITenantContext tenant, IOutletContext outlet, ICurrentUserService user) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> Read(CancellationToken ct, [FromQuery] DateOnly? date = null, [FromQuery] long? cashCountedMinor = null)
    {
        if (tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid actor) return Forbid();
        var businessDate = date ?? DateOnly.FromDateTime(DateTime.UtcNow.AddMinutes(330));
        var result = await reports.ReadAsync(t, o, actor, businessDate, cashCountedMinor, ct);
        return result.Report is null
            ? Problem(statusCode: result.StatusCode, detail: result.Error ?? "Shift close is unavailable.")
            : Ok(new { businessDate = businessDate.ToString("yyyy-MM-dd"), report = result.Report });
    }
}
