using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Inventory;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.DTOs.Inventory;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Npgsql;

namespace HospitalityOS.Api.Controllers;

[ApiController]
[Authorize(Policy = PolicyNames.RequireTenant)]
[Route("api/tenants/current/inventory")]
public sealed class InventoryController : ControllerBase
{
    private readonly ITenantContext _tenantContext;
    private readonly IOutletContext _outletContext;
    private readonly ICurrentUserService _currentUserService;
    private readonly IInventoryService _inventoryService;
    private readonly ILogger<InventoryController> _logger;

    public InventoryController(
        ITenantContext tenantContext,
        IOutletContext outletContext,
        ICurrentUserService currentUserService,
        IInventoryService inventoryService,
        ILogger<InventoryController>? logger = null)
    {
        _tenantContext = tenantContext;
        _outletContext = outletContext;
        _currentUserService = currentUserService;
        _inventoryService = inventoryService;
        _logger = logger ?? NullLogger<InventoryController>.Instance;
    }

    [HttpGet("suppliers")]
    [RequirePermission(Permissions.InventoryRead)]
    public Task<IActionResult> GetSuppliers(CancellationToken cancellationToken) =>
        GuardAsync(async () =>
        {
            if (!TryGetTenantId(out var tenantId, out var error)) return error!;
            return Ok(await _inventoryService.GetSuppliersAsync(tenantId, cancellationToken));
        });

    [HttpPost("suppliers")]
    [RequirePermission(Permissions.InventoryManage)]
    public Task<IActionResult> CreateSupplier(
        [FromBody] UpsertInventorySupplierRequest request,
        CancellationToken cancellationToken) =>
        GuardAsync(async () =>
        {
            if (!TryGetTenantId(out var tenantId, out var error)) return error!;
            return ToActionResult(await _inventoryService.CreateSupplierAsync(tenantId, request, cancellationToken));
        });

    [HttpPut("suppliers/{supplierId:guid}")]
    [RequirePermission(Permissions.InventoryManage)]
    public Task<IActionResult> UpdateSupplier(
        Guid supplierId,
        [FromBody] UpsertInventorySupplierRequest request,
        CancellationToken cancellationToken) =>
        GuardAsync(async () =>
        {
            if (!TryGetTenantId(out var tenantId, out var error)) return error!;
            return ToActionResult(await _inventoryService.UpdateSupplierAsync(tenantId, supplierId, request, cancellationToken));
        });

    [HttpGet("items")]
    [RequirePermission(Permissions.InventoryRead)]
    public Task<IActionResult> GetItems(CancellationToken cancellationToken) =>
        GuardAsync(async () =>
        {
            if (!TryGetTenantId(out var tenantId, out var error)) return error!;
            return Ok(await _inventoryService.GetItemsAsync(tenantId, cancellationToken));
        });

    [HttpPost("items")]
    [RequireOutlet(AllowAssigned = true, Optional = true, RequireTenantGrant = true)]
    [RequirePermission(Permissions.InventoryManage)]
    public Task<IActionResult> CreateItem(
        [FromBody] UpsertInventoryItemRequest request,
        CancellationToken cancellationToken) =>
        GuardAsync(async () =>
        {
            if (!TryGetTenantId(out var tenantId, out var error)) return error!;
            return ToActionResult(await _inventoryService.CreateItemAsync(
                tenantId,
                request,
                _outletContext.OutletId,
                cancellationToken));
        });

    [HttpPut("items/{itemId:guid}")]
    [RequirePermission(Permissions.InventoryManage)]
    public Task<IActionResult> UpdateItem(
        Guid itemId,
        [FromBody] UpsertInventoryItemRequest request,
        CancellationToken cancellationToken) =>
        GuardAsync(async () =>
        {
            if (!TryGetTenantId(out var tenantId, out var error)) return error!;
            return ToActionResult(await _inventoryService.UpdateItemAsync(tenantId, itemId, request, cancellationToken));
        });

    [HttpGet("stock")]
    [RequireOutlet(AllowAssigned = true)]
    [RequirePermission(Permissions.InventoryRead)]
    public Task<IActionResult> GetStock(
        [FromQuery] string? storeCategory = null,
        [FromQuery] string? level = null,
        [FromQuery] string? search = null,
        CancellationToken cancellationToken = default) =>
        GuardAsync(async () =>
        {
            if (!TryGetScope(out var tenantId, out var outletId, out var error)) return error!;
            return Ok(await _inventoryService.GetOutletStockAsync(
                tenantId,
                outletId,
                storeCategory,
                level,
                search,
                cancellationToken));
        });

    [HttpPut("stock/{itemId:guid}/par")]
    [RequireOutlet(AllowAssigned = true)]
    [RequirePermission(Permissions.InventoryManage)]
    public Task<IActionResult> UpdatePar(
        Guid itemId,
        [FromBody] UpdateOutletParRequest request,
        CancellationToken cancellationToken) =>
        GuardAsync(async () =>
        {
            if (!TryGetScope(out var tenantId, out var outletId, out var error)) return error!;
            return ToActionResult(await _inventoryService.UpdateOutletParAsync(
                tenantId,
                outletId,
                itemId,
                request,
                cancellationToken));
        });

    [HttpPost("stock/{itemId:guid}/restock")]
    [RequireOutlet(AllowAssigned = true)]
    [RequirePermission(Permissions.InventoryManage)]
    public Task<IActionResult> Restock(
        Guid itemId,
        [FromBody] RestockInventoryRequest request,
        CancellationToken cancellationToken) =>
        GuardAsync(async () =>
        {
            if (!TryGetScope(out var tenantId, out var outletId, out var error)) return error!;
            var effectiveRequest = string.IsNullOrWhiteSpace(request.IdempotencyKey) &&
                                   Request?.Headers.TryGetValue("Idempotency-Key", out var headerKey) == true
                ? request with { IdempotencyKey = headerKey.FirstOrDefault() }
                : request;
            return ToActionResult(await _inventoryService.RestockAsync(
                tenantId,
                outletId,
                itemId,
                effectiveRequest,
                _currentUserService.UserId,
                cancellationToken));
        });

    [HttpPost("stock/{itemId:guid}/adjust")]
    [RequireOutlet(AllowAssigned = true)]
    [RequirePermission(Permissions.InventoryManage)]
    public Task<IActionResult> Adjust(
        Guid itemId,
        [FromBody] AdjustInventoryRequest request,
        CancellationToken cancellationToken) =>
        GuardAsync(async () =>
        {
            if (!TryGetScope(out var tenantId, out var outletId, out var error)) return error!;
            return ToActionResult(await _inventoryService.AdjustStockAsync(
                tenantId,
                outletId,
                itemId,
                request,
                _currentUserService.UserId,
                cancellationToken));
        });

    [HttpGet("movements")]
    [RequireOutlet(AllowAssigned = true)]
    [RequirePermission(Permissions.InventoryRead)]
    public Task<IActionResult> GetMovements(
        [FromQuery] Guid? itemId = null,
        [FromQuery] int limit = 100,
        CancellationToken cancellationToken = default) =>
        GuardAsync(async () =>
        {
            if (!TryGetScope(out var tenantId, out var outletId, out var error)) return error!;
            return Ok(await _inventoryService.GetMovementsAsync(
                tenantId,
                outletId,
                itemId,
                limit,
                cancellationToken));
        });

    [HttpGet("recipes")]
    [RequirePermission(Permissions.InventoryRead)]
    public Task<IActionResult> GetRecipes(
        [FromQuery] Guid? menuItemId = null,
        CancellationToken cancellationToken = default) =>
        GuardAsync(async () =>
        {
            if (!TryGetTenantId(out var tenantId, out var error)) return error!;
            return Ok(await _inventoryService.GetRecipesAsync(tenantId, menuItemId, cancellationToken));
        });

    [HttpPut("recipes/{menuItemId:guid}")]
    [RequirePermission(Permissions.InventoryManage)]
    public Task<IActionResult> SaveRecipe(
        Guid menuItemId,
        [FromBody] SaveMenuItemRecipeRequest request,
        CancellationToken cancellationToken) =>
        GuardAsync(async () =>
        {
            if (!TryGetTenantId(out var tenantId, out var error)) return error!;
            return ToActionResult(await _inventoryService.SaveMenuItemRecipeAsync(
                tenantId,
                menuItemId,
                request,
                cancellationToken));
        });

    private async Task<IActionResult> GuardAsync(Func<Task<IActionResult>> action)
    {
        try
        {
            return await action();
        }
        catch (PostgresException ex) when (ex.SqlState == PostgresErrorCodes.UndefinedTable || ex.SqlState == PostgresErrorCodes.UndefinedColumn)
        {
            _logger.LogError(ex, "Inventory schema missing or outdated (SQLSTATE {SqlState}).", ex.SqlState);
            return Problem(
                statusCode: StatusCodes.Status503ServiceUnavailable,
                title: "Inventory schema not migrated",
                detail: "Inventory tables are not available in the database yet. Apply supabase/migrations/20261208000001_inventory_management_v1.sql and retry.");
        }
        catch (PostgresException ex) when (ex.SqlState == PostgresErrorCodes.UniqueViolation)
        {
            _logger.LogWarning(ex, "Inventory unique constraint violation.");
            return Problem(
                statusCode: StatusCodes.Status409Conflict,
                title: "Duplicate inventory record",
                detail: "A supplier, SKU, or recipe line with those unique values already exists.");
        }
        catch (PostgresException ex) when (ex.SqlState == PostgresErrorCodes.ForeignKeyViolation)
        {
            _logger.LogWarning(ex, "Inventory foreign key violation.");
            return Problem(
                statusCode: StatusCodes.Status400BadRequest,
                title: "Invalid inventory reference",
                detail: "Referenced supplier, ingredient, outlet, or menu item does not exist.");
        }
        catch (PostgresException ex) when (ex.SqlState == PostgresErrorCodes.CheckViolation)
        {
            _logger.LogWarning(ex, "Inventory check constraint violation.");
            return Problem(
                statusCode: StatusCodes.Status400BadRequest,
                title: "Invalid inventory values",
                detail: "Values violate inventory quantity, unit, cost, or non-blank constraints.");
        }
        catch (NpgsqlException ex)
        {
            _logger.LogError(ex, "Inventory database query failed.");
            return Problem(
                statusCode: StatusCodes.Status503ServiceUnavailable,
                title: "Inventory database unavailable",
                detail: "Unable to query inventory data right now. Please try again.");
        }
        catch (OperationCanceledException) when (HttpContext?.RequestAborted.IsCancellationRequested == true)
        {
            return StatusCode(499);
        }
    }

    private bool TryGetTenantId(out Guid tenantId, out IActionResult? error)
    {
        if (_tenantContext.TenantId is { } tid)
        {
            tenantId = tid;
            error = null;
            return true;
        }

        tenantId = Guid.Empty;
        error = Problem(statusCode: StatusCodes.Status400BadRequest, detail: "Active tenant context is required.");
        return false;
    }

    private bool TryGetScope(out Guid tenantId, out Guid outletId, out IActionResult? error)
    {
        if (!TryGetTenantId(out tenantId, out error))
        {
            outletId = Guid.Empty;
            return false;
        }

        if (_outletContext.OutletId is { } oid)
        {
            outletId = oid;
            error = null;
            return true;
        }

        outletId = Guid.Empty;
        error = Problem(statusCode: StatusCodes.Status400BadRequest, detail: "Select a valid outlet (X-Outlet-Id).");
        return false;
    }

    private IActionResult ToActionResult<T>(InventoryResult<T> result)
    {
        if (!result.Succeeded)
        {
            return Problem(statusCode: result.StatusCode, detail: result.ErrorMessage ?? "Request failed.");
        }

        return StatusCode(result.StatusCode, result.Data);
    }
}
