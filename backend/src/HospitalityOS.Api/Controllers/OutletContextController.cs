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
    [RequireOutlet]
    public async Task<IActionResult> Current(CancellationToken ct)
    {
        if (!tenant.HasTenant || outlet.OutletId is not Guid id) return Forbid();
        var available = OutletSelection.Accessible(tenant.TenantId!.Value, await menu.GetOutletsAsync(tenant.TenantId.Value, ct));
        var selected = available.FirstOrDefault(o => o.Id == id);
        return selected is null ? Forbid() : Ok(selected);
    }
}
