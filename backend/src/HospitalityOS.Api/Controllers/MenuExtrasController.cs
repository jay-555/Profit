using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Menu;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.DTOs.Menu;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace HospitalityOS.Api.Controllers;

/// <summary>Add-on groups that dishes share, menus served at set times, and prices by dining area.</summary>
[ApiController]
[Authorize(Policy = PolicyNames.RequireTenant)]
[Route("api/tenants/current/menu")]
[RequirePermission(Permissions.MenuManage)]
public sealed class MenuExtrasController(ITenantContext tenantContext, IMenuExtrasService extras) : MenuControllerBase(tenantContext)
{
    [HttpGet("addon-groups")]
    public Task<IActionResult> GetSharedAddonGroups(CancellationToken ct) =>
        ForTenant(tenant => extras.GetSharedAddonGroupsAsync(tenant, ct));

    [HttpPost("addon-groups")]
    public Task<IActionResult> CreateSharedAddonGroup([FromBody] SaveSharedAddonGroupRequest request, CancellationToken ct) =>
        ForTenant(tenant => extras.SaveSharedAddonGroupAsync(tenant, null, request, ct));

    [HttpPut("addon-groups/{id:guid}")]
    public Task<IActionResult> UpdateSharedAddonGroup(Guid id, [FromBody] SaveSharedAddonGroupRequest request, CancellationToken ct) =>
        ForTenant(tenant => extras.SaveSharedAddonGroupAsync(tenant, id, request, ct));

    [HttpDelete("addon-groups/{id:guid}")]
    public Task<IActionResult> DeleteSharedAddonGroup(Guid id, CancellationToken ct) =>
        ForTenant(tenant => extras.DeleteSharedAddonGroupAsync(tenant, id, ct));

    [HttpGet("timed-menus")]
    public Task<IActionResult> GetTimedMenus(CancellationToken ct) =>
        ForTenant(tenant => extras.GetTimedMenusAsync(tenant, ct));

    [HttpPost("timed-menus")]
    public Task<IActionResult> CreateTimedMenu([FromBody] SaveTimedMenuRequest request, CancellationToken ct) =>
        ForTenant(tenant => extras.SaveTimedMenuAsync(tenant, null, request, ct));

    [HttpPut("timed-menus/{id:guid}")]
    public Task<IActionResult> UpdateTimedMenu(Guid id, [FromBody] SaveTimedMenuRequest request, CancellationToken ct) =>
        ForTenant(tenant => extras.SaveTimedMenuAsync(tenant, id, request, ct));

    [HttpDelete("timed-menus/{id:guid}")]
    public Task<IActionResult> DeleteTimedMenu(Guid id, CancellationToken ct) =>
        ForTenant(tenant => extras.DeleteTimedMenuAsync(tenant, id, ct));

    [HttpGet("area-prices")]
    public Task<IActionResult> GetAreaPrices(CancellationToken ct) =>
        ForTenant(tenant => extras.GetAreaPricesAsync(tenant, ct));

    /// <summary>Saves every price of one area. A dish left out goes back to its usual price.</summary>
    [HttpPut("area-prices/{areaId:guid}")]
    public Task<IActionResult> SaveAreaPrices(Guid areaId, [FromBody] SaveAreaPricesRequest request, CancellationToken ct) =>
        ForTenant(tenant => extras.SaveAreaPricesAsync(tenant, areaId, request, ct));

    private async Task<IActionResult> ForTenant<T>(Func<Guid, Task<MenuResult<T>>> work) =>
        TryGetTenantId(out var tenantId, out var errorResult) ? ToActionResult(await work(tenantId)) : errorResult!;
}
