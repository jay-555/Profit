using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Menu;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Services;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace HospitalityOS.Api.Controllers;

[ApiController]
[Authorize(Policy = PolicyNames.RequireTenant)]
[RequirePermission(Permissions.TenantRead)]
[Route("api/tenants/current/outlet-context")]
public sealed class OutletContextController(
    ITenantContext tenant,
    ICurrentUserService user,
    IMenuService menu,
    IStaffOutletAssignments assignments,
    IStaffOutletRoleService outletRoles) : ControllerBase
{
    [HttpGet("available")]
    public async Task<IActionResult> Available(CancellationToken ct)
    {
        if (!tenant.HasTenant || !user.IsAuthenticated || user.UserId is not Guid userId) return Forbid();
        var tenantId = tenant.TenantId!.Value;
        var available = OutletSelection.Accessible(tenantId, await menu.GetOutletsAsync(tenantId, ct));
        if (string.Equals(tenant.MembershipRole, AppRoles.Owner, StringComparison.OrdinalIgnoreCase)) return Ok(available);
        var ids = await assignments.AccessibleIdsAsync(tenantId, userId, ct);
        return Ok(OutletSelection.Assigned(tenantId, available, ids));
    }

    [HttpGet]
    public async Task<IActionResult> Current(CancellationToken ct)
    {
        if (!tenant.HasTenant || !user.IsAuthenticated || user.UserId is not Guid userId) return Forbid();
        if (!OutletSelection.TryParse(Request.Headers["X-Outlet-Id"].ToArray(), out var id))
            return Problem(statusCode: 400, detail: "Select a valid outlet.");

        var tenantId = tenant.TenantId!.Value;
        var selected = OutletSelection.Accessible(tenantId, await menu.GetOutletsAsync(tenantId, ct)).FirstOrDefault(o => o.Id == id);
        if (selected is null) return Forbid();

        var isOwner = string.Equals(tenant.MembershipRole, AppRoles.Owner, StringComparison.OrdinalIgnoreCase);
        OutletScopedAccess? scoped = null;
        if (!isOwner)
        {
            scoped = await outletRoles.GetOutletScopedAccessAsync(tenantId, userId, id, ct);
            if (scoped is null) return Forbid();
        }

        return Ok(new
        {
            selected.Id,
            selected.TenantId,
            selected.Name,
            selected.Code,
            selected.IsActive,
            selected.CreatedAt,
            selected.UpdatedAt,
            OutletRole = scoped?.RoleKey ?? tenant.MembershipRole,
            Permissions = scoped?.Permissions ?? tenant.EffectivePermissions ?? Array.Empty<string>()
        });
    }
}
