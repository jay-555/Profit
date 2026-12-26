using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Reports;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace HospitalityOS.Api.Controllers;

/// <summary>
/// Owner sales reports for one outlet and an IST date range. Needs reports:read and billing:read.
/// </summary>
[ApiController, Authorize(Policy = PolicyNames.RequireTenant), RequireOutlet(AllowAssigned = true)]
[RequirePermission(Permissions.TenantRead), RequirePermission(Permissions.ReportsRead), RequirePermission(Permissions.BillingRead)]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
[Route("api/tenants/current/reports/sales")]
public sealed class SalesReportsController(ISalesReportsRepository reports, ITenantContext tenant, IOutletContext outlet, ICurrentUserService user) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> Read(CancellationToken ct, [FromQuery] DateOnly? from = null, [FromQuery] DateOnly? to = null)
    {
        if (tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid actor) return Forbid();
        var today = DateOnly.FromDateTime(DateTime.UtcNow.AddMinutes(330));
        var start = from ?? today;
        var end = to ?? start;
        var result = await reports.ReadAsync(t, o, actor, start, end, ct);
        if (result.Report is not null)
            return Ok(new { from = start.ToString("yyyy-MM-dd"), to = end.ToString("yyyy-MM-dd"), report = result.Report });

        var problem = new ProblemDetails
        {
            Status = result.StatusCode,
            Title = result.StatusCode switch
            {
                400 => "Invalid request",
                403 => "Access denied",
                _ => "Reports unavailable"
            },
            Detail = result.Error ?? "Reports are unavailable.",
            Instance = HttpContext.Request.Path
        };
        if (!string.IsNullOrWhiteSpace(result.ErrorCode))
            problem.Extensions["errorCode"] = result.ErrorCode;
        return new ObjectResult(problem) { StatusCode = result.StatusCode };
    }
}
