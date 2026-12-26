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
[Route("api/tenants/current/menu/categories")]
[Route("api/menu/categories")]
public sealed class MenuCategoriesController : MenuControllerBase
{
    private readonly IMenuService _menuService;

    public MenuCategoriesController(ITenantContext tenantContext, IMenuService menuService)
        : base(tenantContext)
    {
        _menuService = menuService;
    }

    [HttpGet]
    [RequirePermission(Permissions.MenuRead)]
    public async Task<IActionResult> GetCategories(
        [FromQuery] bool includeArchived = false,
        CancellationToken cancellationToken = default)
    {
        if (!TryGetTenantId(out var tenantId, out var errorResult))
        {
            return errorResult!;
        }

        var categories = await _menuService.GetCategoriesAsync(tenantId, includeArchived, cancellationToken);
        return Ok(categories);
    }

    [HttpPost]
    [RequirePermission(Permissions.MenuManage)]
    public async Task<IActionResult> CreateCategory(
        [FromBody] UpsertMenuCategoryRequest request,
        CancellationToken cancellationToken)
    {
        if (!TryGetTenantId(out var tenantId, out var errorResult))
        {
            return errorResult!;
        }

        var result = await _menuService.CreateCategoryAsync(tenantId, request, cancellationToken);
        return ToActionResult(result);
    }

    [HttpPut("{categoryId:guid}")]
    [RequirePermission(Permissions.MenuManage)]
    public async Task<IActionResult> UpdateCategory(
        Guid categoryId,
        [FromBody] UpsertMenuCategoryRequest request,
        CancellationToken cancellationToken)
    {
        if (!TryGetTenantId(out var tenantId, out var errorResult))
        {
            return errorResult!;
        }

        var result = await _menuService.UpdateCategoryAsync(tenantId, categoryId, request, cancellationToken);
        return ToActionResult(result);
    }

    [HttpPatch("reorder")]
    [RequirePermission(Permissions.MenuManage)]
    public async Task<IActionResult> ReorderCategories(
        [FromBody] ReorderMenuCategoriesRequest request,
        CancellationToken cancellationToken)
    {
        if (!TryGetTenantId(out var tenantId, out var errorResult))
        {
            return errorResult!;
        }

        var result = await _menuService.ReorderCategoriesAsync(tenantId, request, cancellationToken);
        return ToActionResult(result);
    }

    [HttpPost("{categoryId:guid}/archive")]
    [RequirePermission(Permissions.MenuManage)]
    public async Task<IActionResult> SetCategoryArchived(
        Guid categoryId,
        [FromQuery] bool archived = true,
        CancellationToken cancellationToken = default)
    {
        if (!TryGetTenantId(out var tenantId, out var errorResult))
        {
            return errorResult!;
        }

        var result = await _menuService.SetCategoryArchivedAsync(tenantId, categoryId, archived, cancellationToken);
        return ToActionResult(result);
    }

    [HttpDelete("{categoryId:guid}")]
    [RequirePermission(Permissions.MenuManage)]
    public async Task<IActionResult> DeleteCategory(
        Guid categoryId,
        CancellationToken cancellationToken)
    {
        if (!TryGetTenantId(out var tenantId, out var errorResult))
        {
            return errorResult!;
        }

        var result = await _menuService.DeleteCategoryAsync(tenantId, categoryId, cancellationToken);
        return ToActionResult(result);
    }
}
