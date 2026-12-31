using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Menu;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.DTOs.Menu;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace HospitalityOS.Api.Controllers;

[ApiController]
[Authorize(Policy = PolicyNames.RequireTenant)]
[Route("api/tenants/current/menu/items")]
[Route("api/menu/items")]
public sealed class MenuItemsController : MenuControllerBase
{
    private readonly IMenuService _menuService;
    private readonly ICurrentUserService _currentUserService;

    public MenuItemsController(
        ITenantContext tenantContext,
        IMenuService menuService,
        ICurrentUserService currentUserService)
        : base(tenantContext)
    {
        _menuService = menuService;
        _currentUserService = currentUserService;
    }

    [HttpGet]
    [RequirePermission(Permissions.MenuRead)]
    public async Task<IActionResult> GetMenuItems(
        [FromQuery] Guid? categoryId = null,
        [FromQuery] Guid? outletId = null,
        [FromQuery] string? dietaryType = null,
        [FromQuery] bool only86 = false,
        [FromQuery] string? search = null,
        [FromQuery] bool includeArchived = false,
        CancellationToken cancellationToken = default)
    {
        if (!TryGetTenantId(out var tenantId, out var errorResult))
        {
            return errorResult!;
        }

        var items = await _menuService.GetMenuItemsAsync(
            tenantId,
            categoryId,
            outletId,
            includeArchived,
            dietaryType,
            only86,
            search,
            cancellationToken);
        return Ok(items);
    }

    [HttpGet("{itemId:guid}")]
    [RequirePermission(Permissions.MenuRead)]
    public async Task<IActionResult> GetMenuItemById(
        Guid itemId,
        CancellationToken cancellationToken)
    {
        if (!TryGetTenantId(out var tenantId, out var errorResult))
        {
            return errorResult!;
        }

        var result = await _menuService.GetMenuItemByIdAsync(tenantId, itemId, cancellationToken);
        return ToActionResult(result);
    }

    [HttpPost]
    [RequirePermission(Permissions.MenuManage)]
    public async Task<IActionResult> CreateMenuItem(
        [FromBody] UpsertMenuItemRequest request,
        CancellationToken cancellationToken)
    {
        if (!TryGetTenantId(out var tenantId, out var errorResult))
        {
            return errorResult!;
        }

        var result = await _menuService.CreateMenuItemAsync(tenantId, request, cancellationToken);
        return ToActionResult(result);
    }

    /// <summary>Checks a list of dishes and, unless only checking, adds all of them or none.</summary>
    [HttpPost("bulk")]
    [RequirePermission(Permissions.MenuManage)]
    public async Task<IActionResult> BulkAddDishes(
        [FromBody] BulkAddDishesRequest request,
        CancellationToken cancellationToken)
    {
        if (!TryGetTenantId(out var tenantId, out var errorResult))
        {
            return errorResult!;
        }

        return ToActionResult(await _menuService.BulkAddDishesAsync(tenantId, request, cancellationToken, _currentUserService.UserId));
    }

    /// <summary>Changes the price, category, station or availability of many dishes: all of them or none.</summary>
    /// <summary>Takes a bulk list back while none of its dishes was ordered or changed.</summary>
    [HttpPost("bulk/undo")]
    [RequirePermission(Permissions.MenuManage)]
    public async Task<IActionResult> UndoBulk([FromBody] UndoBulkRequest request, CancellationToken cancellationToken)
    {
        if (!TryGetTenantId(out var tenantId, out var errorResult))
        {
            return errorResult!;
        }

        return ToActionResult(await _menuService.UndoBulkAsync(tenantId, request, _currentUserService.UserId, cancellationToken));
    }

    [HttpPatch("bulk")]
    [RequirePermission(Permissions.MenuManage)]
    public async Task<IActionResult> BulkEditDishes(
        [FromBody] BulkEditDishesRequest request,
        CancellationToken cancellationToken)
    {
        if (!TryGetTenantId(out var tenantId, out var errorResult))
        {
            return errorResult!;
        }

        return ToActionResult(await _menuService.BulkEditDishesAsync(
            tenantId, request, _currentUserService.UserId, cancellationToken));
    }

    [HttpPut("{itemId:guid}")]
    [RequirePermission(Permissions.MenuManage)]
    public async Task<IActionResult> UpdateMenuItem(
        Guid itemId,
        [FromBody] UpsertMenuItemRequest request,
        CancellationToken cancellationToken)
    {
        if (!TryGetTenantId(out var tenantId, out var errorResult))
        {
            return errorResult!;
        }

        var result = await _menuService.UpdateMenuItemAsync(tenantId, itemId, request, cancellationToken);
        return ToActionResult(result);
    }

    [HttpPost("{itemId:guid}/archive")]
    [RequirePermission(Permissions.MenuManage)]
    public async Task<IActionResult> SetMenuItemArchived(
        Guid itemId,
        [FromQuery] bool archived = true,
        CancellationToken cancellationToken = default)
    {
        if (!TryGetTenantId(out var tenantId, out var errorResult))
        {
            return errorResult!;
        }

        var result = await _menuService.SetMenuItemArchivedAsync(tenantId, itemId, archived, cancellationToken);
        return ToActionResult(result);
    }

    [HttpPut("{itemId:guid}/outlets/{outletId:guid}")]
    [RequirePermission(Permissions.MenuManage)]
    public async Task<IActionResult> UpsertOutletMenuItem(
        Guid itemId,
        Guid outletId,
        [FromBody] UpsertOutletMenuItemRequest request,
        CancellationToken cancellationToken)
    {
        if (!TryGetTenantId(out var tenantId, out var errorResult))
        {
            return errorResult!;
        }

        var result = await _menuService.UpsertOutletMenuItemAsync(
            tenantId,
            outletId,
            itemId,
            request,
            _currentUserService.UserId,
            cancellationToken);
        return ToActionResult(result);
    }

    [HttpPatch("{itemId:guid}/availability")]
    [RequirePermission(Permissions.MenuToggleAvailability)]
    public async Task<IActionResult> ToggleAvailability(
        Guid itemId,
        [FromBody] ToggleMenuAvailabilityRequest request,
        CancellationToken cancellationToken)
    {
        if (!TryGetTenantId(out var tenantId, out var errorResult))
        {
            return errorResult!;
        }

        var result = await _menuService.ToggleAvailabilityAsync(
            tenantId,
            itemId,
            request,
            _currentUserService.UserId,
            cancellationToken);
        return ToActionResult(result);
    }

    [HttpPut("{itemId:guid}/outlets/{outletId:guid}/availability")]
    [RequirePermission(Permissions.MenuToggleAvailability)]
    public async Task<IActionResult> ToggleOutletAvailability(
        Guid itemId,
        Guid outletId,
        [FromBody] ToggleOutletAvailabilityRequest request,
        CancellationToken cancellationToken)
    {
        if (!TryGetTenantId(out var tenantId, out var errorResult))
        {
            return errorResult!;
        }

        var result = await _menuService.ToggleAvailabilityAsync(
            tenantId,
            itemId,
            new ToggleMenuAvailabilityRequest(
                IsAvailable: request.IsAvailable,
                OutletId: outletId,
                Reason: request.Reason,
                Until: request.Until),
            _currentUserService.UserId,
            cancellationToken);
        return ToActionResult(result);
    }

    [HttpGet("{itemId:guid}/availability-logs")]
    [RequirePermission(Permissions.MenuRead)]
    public async Task<IActionResult> GetAvailabilityLogs(
        Guid itemId,
        CancellationToken cancellationToken)
    {
        if (!TryGetTenantId(out var tenantId, out var errorResult))
        {
            return errorResult!;
        }

        var result = await _menuService.GetAvailabilityLogsAsync(tenantId, itemId, cancellationToken);
        return ToActionResult(result);
    }

    [HttpDelete("{itemId:guid}")]
    [RequirePermission(Permissions.MenuManage)]
    public async Task<IActionResult> DeleteMenuItem(
        Guid itemId,
        CancellationToken cancellationToken)
    {
        if (!TryGetTenantId(out var tenantId, out var errorResult))
        {
            return errorResult!;
        }

        var result = await _menuService.DeleteMenuItemAsync(tenantId, itemId, cancellationToken);
        return ToActionResult(result);
    }
}
