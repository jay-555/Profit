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
[Route("api/tenants/current/kitchen-stations")]
[Route("api/menu/stations")]
public sealed class KitchenStationsController : MenuControllerBase
{
    private readonly IMenuService _menuService;

    public KitchenStationsController(ITenantContext tenantContext, IMenuService menuService)
        : base(tenantContext)
    {
        _menuService = menuService;
    }

    [HttpGet]
    [RequirePermission(Permissions.MenuRead)]
    public async Task<IActionResult> GetKitchenStations(
        [FromQuery] Guid? outletId = null,
        CancellationToken cancellationToken = default)
    {
        if (!TryGetTenantId(out var tenantId, out var errorResult))
        {
            return errorResult!;
        }

        var stations = await _menuService.GetKitchenStationsAsync(tenantId, outletId, cancellationToken);
        return Ok(stations);
    }

    [HttpPost]
    [RequirePermission(Permissions.MenuManage)]
    public async Task<IActionResult> CreateKitchenStation(
        [FromBody] UpsertKitchenStationRequest request,
        CancellationToken cancellationToken)
    {
        if (!TryGetTenantId(out var tenantId, out var errorResult))
        {
            return errorResult!;
        }

        var result = await _menuService.CreateKitchenStationAsync(tenantId, request, cancellationToken);
        return ToActionResult(result);
    }

    [HttpPut("{stationId:guid}")]
    [RequirePermission(Permissions.MenuManage)]
    public async Task<IActionResult> UpdateKitchenStation(
        Guid stationId,
        [FromBody] UpsertKitchenStationRequest request,
        CancellationToken cancellationToken)
    {
        if (!TryGetTenantId(out var tenantId, out var errorResult))
        {
            return errorResult!;
        }

        var result = await _menuService.UpdateKitchenStationAsync(tenantId, stationId, request, cancellationToken);
        return ToActionResult(result);
    }

    [HttpDelete("{stationId:guid}")]
    [RequirePermission(Permissions.MenuManage)]
    public async Task<IActionResult> DeleteKitchenStation(
        Guid stationId,
        [FromQuery] bool leaveDishesWithoutStation = false,
        CancellationToken cancellationToken = default)
    {
        if (!TryGetTenantId(out var tenantId, out var errorResult))
        {
            return errorResult!;
        }

        var result = await _menuService.DeleteKitchenStationAsync(tenantId, stationId, leaveDishesWithoutStation, cancellationToken);
        return ToActionResult(result);
    }
}
