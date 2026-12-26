using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Reports;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace HospitalityOS.Api.Controllers;

[ApiController]
[Authorize(Policy = PolicyNames.RequireTenant)]
[RequirePermission(Permissions.TenantRead)]
[RequirePermission(Permissions.ReportsRead)]
[RequirePermission(Permissions.BillingRead)]
[RequireOutlet(AllowAssigned = true, Optional = true)]
[Route("api/tenants/current/dashboard")]
public sealed class DashboardSummaryController(
    ITenantContext tenantContext,
    IOutletContext outletContext,
    ICurrentUserService currentUser,
    IDashboardSummaryRepository repository) : ControllerBase
{
    [HttpGet("summary")]
    public async Task<IActionResult> GetSummary(CancellationToken ct)
    {
        if (tenantContext.TenantId is not Guid tenantId || !currentUser.IsAuthenticated || currentUser.UserId is null)
            return Forbid();

        IReadOnlyList<Guid>? allowedOutletIds = null;
        if (!string.Equals(tenantContext.MembershipRole, AppRoles.Owner, StringComparison.OrdinalIgnoreCase))
        {
            // Assignment alone does not grant financial access to every outlet.
            if (outletContext.OutletId is not Guid selectedId) return Forbid();
            allowedOutletIds = new[] { selectedId };
        }

        var summary = await repository.GetSummaryAsync(tenantId, outletContext.OutletId, allowedOutletIds, ct);
        return Ok(summary);
    }
}
