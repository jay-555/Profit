using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Menu;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.DTOs.Menu;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace HospitalityOS.Api.Controllers;

[ApiController]
[Authorize(Policy = PolicyNames.RequireTenant)]
[Route("api/tenants/current/outlets")]
public sealed class OutletsController : MenuControllerBase
{
    private readonly ITenantContext _tenantContext;
    private readonly IMenuService _menuService;

    public OutletsController(ITenantContext tenantContext, IMenuService menuService)
        : base(tenantContext)
    {
        _tenantContext = tenantContext;
        _menuService = menuService;
    }

    [HttpGet]
    [RequirePermission(Permissions.MenuRead, orSetup: true)]
    public async Task<IActionResult> GetOutlets(CancellationToken cancellationToken)
    {
        if (!TryGetTenantId(out var tenantId, out var errorResult))
        {
            return errorResult!;
        }

        var outlets = await _menuService.GetOutletsAsync(tenantId, cancellationToken);
        return Ok(outlets);
    }

    [HttpPost]
    [RequirePermission(Permissions.MenuManage, orSetup: true)]
    public async Task<IActionResult> CreateOutlet(
        [FromBody] UpsertOutletRequest request,
        CancellationToken cancellationToken)
    {
        if (!TryGetTenantId(out var tenantId, out var errorResult))
        {
            return errorResult!;
        }

        if (SetupIsOff())
        {
            return Forbid();
        }

        var result = await _menuService.CreateOutletAsync(tenantId, request, cancellationToken);
        return ToActionResult(result);
    }

    [HttpPut("{outletId:guid}")]
    [RequirePermission(Permissions.MenuManage, orSetup: true)]
    public async Task<IActionResult> UpdateOutlet(
        Guid outletId,
        [FromBody] UpsertOutletRequest request,
        CancellationToken cancellationToken)
    {
        if (!TryGetTenantId(out var tenantId, out var errorResult))
        {
            return errorResult!;
        }

        if (SetupIsOff())
        {
            return Forbid();
        }

        var result = await _menuService.UpdateOutletAsync(tenantId, outletId, request, cancellationToken);
        return ToActionResult(result);
    }

    /// <summary>Admins change outlets through the menu permission. An owner always has Setup unless the Super Admin turned it off.</summary>
    private bool SetupIsOff() =>
        _tenantContext.MembershipRole == AppRoles.Owner
        && _tenantContext.EffectivePermissions?.Contains(Permissions.TenantManage) == false;
}
