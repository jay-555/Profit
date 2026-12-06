using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Menu;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Services;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace HospitalityOS.Api.Controllers;

[ApiController]
[Authorize(Policy = PolicyNames.RequireTenant)]
[RequirePermission(Permissions.TenantManage)]
[Route("api/tenants/current/outlet-context")]
public sealed class OutletContextController(ITenantContext tenant, IOutletContext outlet, IMenuService menu) : ControllerBase
{
    [HttpGet("available")]
    public async Task<IActionResult> Available(CancellationToken ct)
    {
        if (!tenant.HasTenant || tenant.MembershipRole != AppRoles.Owner) return Forbid();
        return Ok(OutletSelection.Accessible(tenant.TenantId!.Value, await menu.GetOutletsAsync(tenant.TenantId.Value, ct)));
    }

    [HttpGet]
    public async Task<IActionResult> Current(CancellationToken ct)
    {
        if (!tenant.HasTenant || tenant.MembershipRole != AppRoles.Owner) return Forbid();
        if (!OutletSelection.TryParse(Request.Headers["X-Outlet-Id"].ToArray(), out var id))
            return Problem(statusCode: 400, detail: "Select a valid outlet.");
        var available = OutletSelection.Accessible(tenant.TenantId!.Value, await menu.GetOutletsAsync(tenant.TenantId.Value, ct));
        var selected = available.FirstOrDefault(o => o.Id == id);
        if (selected is null) return Forbid();
        outlet.SetOutlet(selected.Id);
        return Ok(selected);
    }
}
