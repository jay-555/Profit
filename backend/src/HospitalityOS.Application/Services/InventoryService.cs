using HospitalityOS.Application.Abstractions.Inventory;
using HospitalityOS.Application.Abstractions.Menu;
using HospitalityOS.Application.DTOs.Inventory;
using HospitalityOS.Domain.Constants;

namespace HospitalityOS.Application.Services;

public sealed class InventoryService : IInventoryService
{
    private readonly IInventoryRepository _repository;
    private readonly IMenuRepository _menuRepository;

    public InventoryService(IInventoryRepository repository, IMenuRepository menuRepository)
    {
        _repository = repository;
        _menuRepository = menuRepository;
    }

    public Task<IReadOnlyList<InventorySupplierDto>> GetSuppliersAsync(
        Guid tenantId,
        CancellationToken cancellationToken = default) =>
        _repository.GetSuppliersAsync(tenantId, cancellationToken);

    public async Task<InventoryResult<InventorySupplierDto>> CreateSupplierAsync(
        Guid tenantId,
        UpsertInventorySupplierRequest request,
        CancellationToken cancellationToken = default)
    {
        var name = request.Name?.Trim() ?? string.Empty;
        if (string.IsNullOrWhiteSpace(name))
        {
            return Fail<InventorySupplierDto>(400, "Supplier name is required.");
        }

        if (await _repository.SupplierNameExistsAsync(tenantId, name, null, cancellationToken))
        {
            return Fail<InventorySupplierDto>(409, $"Supplier '{name}' already exists.");
        }

        var created = await _repository.CreateSupplierAsync(
            tenantId,
            NormalizeSupplierRequest(request, name),
            cancellationToken);
        return Ok(201, created);
    }

    public async Task<InventoryResult<InventorySupplierDto>> UpdateSupplierAsync(
        Guid tenantId,
        Guid supplierId,
        UpsertInventorySupplierRequest request,
        CancellationToken cancellationToken = default)
    {
        var name = request.Name?.Trim() ?? string.Empty;
        if (string.IsNullOrWhiteSpace(name))
        {
            return Fail<InventorySupplierDto>(400, "Supplier name is required.");
        }

        if (await _repository.GetSupplierByIdAsync(tenantId, supplierId, cancellationToken) is null)
        {
            return Fail<InventorySupplierDto>(404, "Supplier not found.");
        }

        if (await _repository.SupplierNameExistsAsync(tenantId, name, supplierId, cancellationToken))
        {
            return Fail<InventorySupplierDto>(409, $"Supplier '{name}' already exists.");
        }

        var updated = await _repository.UpdateSupplierAsync(
            tenantId,
            supplierId,
            NormalizeSupplierRequest(request, name),
            cancellationToken);
        return updated is null ? Fail<InventorySupplierDto>(404, "Supplier not found.") : Ok(200, updated);
    }

    public Task<IReadOnlyList<InventoryItemDto>> GetItemsAsync(
        Guid tenantId,
        CancellationToken cancellationToken = default) =>
        _repository.GetItemsAsync(tenantId, cancellationToken);

    public async Task<InventoryResult<InventoryItemDto>> CreateItemAsync(
        Guid tenantId,
        UpsertInventoryItemRequest request,
        Guid? activeOutletId = null,
        CancellationToken cancellationToken = default)
    {
        if (request.InitialParLevel is < 0 || request.InitialReorderPoint is < 0)
        {
            return Fail<InventoryItemDto>(400, "Initial par level and reorder point must be zero or positive.");
        }

        var normalized = await ValidateAndNormalizeItemAsync(tenantId, request, null, cancellationToken);
        if (!normalized.Succeeded || normalized.Data is null)
        {
            return Fail<InventoryItemDto>(normalized.StatusCode, normalized.ErrorMessage!);
        }

        var created = await _repository.CreateItemAsync(tenantId, normalized.Data, activeOutletId, cancellationToken);
        return Ok(201, created);
    }

    public async Task<InventoryResult<InventoryItemDto>> UpdateItemAsync(
        Guid tenantId,
        Guid itemId,
        UpsertInventoryItemRequest request,
        CancellationToken cancellationToken = default)
    {
        if (await _repository.GetItemByIdAsync(tenantId, itemId, cancellationToken) is null)
        {
            return Fail<InventoryItemDto>(404, "Ingredient not found.");
        }

        var normalized = await ValidateAndNormalizeItemAsync(tenantId, request, itemId, cancellationToken);
        if (!normalized.Succeeded || normalized.Data is null)
        {
            return Fail<InventoryItemDto>(normalized.StatusCode, normalized.ErrorMessage!);
        }

        var updated = await _repository.UpdateItemAsync(tenantId, itemId, normalized.Data, cancellationToken);
        return updated is null ? Fail<InventoryItemDto>(404, "Ingredient not found.") : Ok(200, updated);
    }

    public Task<IReadOnlyList<OutletStockItemDto>> GetOutletStockAsync(
        Guid tenantId,
        Guid outletId,
        string? storeCategory = null,
        string? level = null,
        string? search = null,
        CancellationToken cancellationToken = default) =>
        _repository.GetOutletStockAsync(
            tenantId,
            outletId,
            NormalizeOptional(storeCategory),
            NormalizeOptional(level)?.ToLowerInvariant(),
            NormalizeOptional(search),
            cancellationToken);

    public async Task<InventoryResult<OutletStockItemDto>> UpdateOutletParAsync(
        Guid tenantId,
        Guid outletId,
        Guid itemId,
        UpdateOutletParRequest request,
        CancellationToken cancellationToken = default)
    {
        if (request.ParLevel < 0 || request.ReorderPoint < 0)
        {
            return Fail<OutletStockItemDto>(400, "Par level and reorder point must be zero or positive.");
        }

        if (await _repository.GetItemByIdAsync(tenantId, itemId, cancellationToken) is null)
        {
            return Fail<OutletStockItemDto>(404, "Ingredient not found.");
        }

        var updated = await _repository.UpdateOutletParAsync(
            tenantId,
            outletId,
            itemId,
            request.ParLevel,
            request.ReorderPoint,
            cancellationToken);
        return updated is null ? Fail<OutletStockItemDto>(404, "Ingredient or outlet not found.") : Ok(200, updated);
    }

    public async Task<InventoryResult<OutletStockItemDto>> RestockAsync(
        Guid tenantId,
        Guid outletId,
        Guid itemId,
        RestockInventoryRequest request,
        Guid? actorId,
        CancellationToken cancellationToken = default)
    {
        if (request.Quantity <= 0)
        {
            return Fail<OutletStockItemDto>(400, "Restock quantity must be greater than zero.");
        }

        if (request.UnitCost < 0)
        {
            return Fail<OutletStockItemDto>(400, "Unit cost must be zero or positive.");
        }

        var movementType = string.IsNullOrWhiteSpace(request.MovementType)
            ? InventoryMovementTypes.Restock
            : request.MovementType.Trim().ToLowerInvariant();
        if (movementType is not (InventoryMovementTypes.GrnReceipt or InventoryMovementTypes.Restock))
        {
            return Fail<OutletStockItemDto>(400, "Use goods receipt or restock. Transfers require both outlets.");
        }

        var idempotencyKey = NormalizeOptional(request.IdempotencyKey);
        if (idempotencyKey is null)
        {
            return Fail<OutletStockItemDto>(400, "An idempotency key is required for restock submissions.");
        }
        if (idempotencyKey.Length > 128)
        {
            return Fail<OutletStockItemDto>(400, "Idempotency key cannot exceed 128 characters.");
        }

        if (await _repository.GetItemByIdAsync(tenantId, itemId, cancellationToken) is null)
        {
            return Fail<OutletStockItemDto>(404, "Ingredient not found.");
        }

        return await _repository.ApplyInboundMovementAsync(
            tenantId,
            outletId,
            itemId,
            request.Quantity,
            request.UnitCost,
            movementType,
            NormalizeOptional(request.ReferenceType),
            request.ReferenceId,
            NormalizeOptional(request.Reason),
            actorId,
            idempotencyKey,
            cancellationToken);
    }

    public async Task<InventoryResult<OutletStockItemDto>> AdjustStockAsync(
        Guid tenantId,
        Guid outletId,
        Guid itemId,
        AdjustInventoryRequest request,
        Guid? actorId,
        CancellationToken cancellationToken = default)
    {
        var movementType = InventoryMovementTypes.NormalizeAdjustment(request.MovementType);
        if (movementType is null)
        {
            return Fail<OutletStockItemDto>(400, "Adjustment type must be wastage, spoilage, adjustment, or stock_take.");
        }

        var reason = NormalizeOptional(request.Reason);
        if (reason is null)
        {
            return Fail<OutletStockItemDto>(400, "A reason is required for wastage and stock adjustments.");
        }

        if (movementType == InventoryMovementTypes.StockTake)
        {
            if (request.Quantity < 0)
            {
                return Fail<OutletStockItemDto>(400, "Counted stock-take quantity cannot be negative.");
            }
            if (request.ExpectedVersion is null or < 0)
            {
                return Fail<OutletStockItemDto>(400, "Expected balance version is required for stock-take reconciliation.");
            }
        }
        else if (movementType is InventoryMovementTypes.Wastage or InventoryMovementTypes.Spoilage)
        {
            if (request.Quantity <= 0)
            {
                return Fail<OutletStockItemDto>(400, "Wastage or spoilage quantity must be greater than zero.");
            }
        }
        else if (request.Quantity == 0)
        {
            return Fail<OutletStockItemDto>(400, "Adjustment delta cannot be zero.");
        }

        if (await _repository.GetItemByIdAsync(tenantId, itemId, cancellationToken) is null)
        {
            return Fail<OutletStockItemDto>(404, "Ingredient not found.");
        }

        return await _repository.ApplyAdjustmentMovementAsync(
            tenantId,
            outletId,
            itemId,
            movementType,
            request.Quantity,
            reason,
            actorId,
            request.ExpectedVersion,
            cancellationToken);
    }

    public Task<IReadOnlyList<InventoryMovementDto>> GetMovementsAsync(
        Guid tenantId,
        Guid outletId,
        Guid? itemId = null,
        int limit = 100,
        CancellationToken cancellationToken = default) =>
        _repository.GetMovementsAsync(tenantId, outletId, itemId, Math.Clamp(limit, 1, 500), cancellationToken);

    public Task<IReadOnlyList<MenuItemRecipeLineDto>> GetRecipesAsync(
        Guid tenantId,
        Guid? menuItemId = null,
        CancellationToken cancellationToken = default) =>
        _repository.GetRecipesAsync(tenantId, menuItemId, cancellationToken);

    public async Task<InventoryResult<IReadOnlyList<MenuItemRecipeLineDto>>> SaveMenuItemRecipeAsync(
        Guid tenantId,
        Guid menuItemId,
        SaveMenuItemRecipeRequest request,
        CancellationToken cancellationToken = default)
    {
        var menuItem = await _menuRepository.GetMenuItemByIdAsync(tenantId, menuItemId, cancellationToken);
        if (menuItem is null)
        {
            return Fail<IReadOnlyList<MenuItemRecipeLineDto>>(404, "Menu item not found.");
        }

        var normalizedLines = new List<RecipeIngredientInput>();
        var seenKeys = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        foreach (var line in request.Ingredients ?? [])
        {
            if (line.QuantityRequired <= 0)
            {
                return Fail<IReadOnlyList<MenuItemRecipeLineDto>>(400, "Recipe ingredient quantity must be greater than zero.");
            }

            if (line.VariantId is Guid variantId && menuItem.Variants.All(v => v.Id != variantId))
            {
                return Fail<IReadOnlyList<MenuItemRecipeLineDto>>(400, "Selected variant does not belong to this dish.");
            }

            var ingredient = await _repository.GetItemByIdAsync(tenantId, line.InventoryItemId, cancellationToken);
            if (ingredient is null)
            {
                return Fail<IReadOnlyList<MenuItemRecipeLineDto>>(404, "One or more recipe ingredients were not found.");
            }

            var unit = string.IsNullOrWhiteSpace(line.Unit)
                ? ingredient.BaseUnit
                : InventoryUnits.Normalize(line.Unit);
            if (unit is null)
            {
                return Fail<IReadOnlyList<MenuItemRecipeLineDto>>(400, "Recipe unit must be kg, g, l, ml, or pcs.");
            }

            if (!InventoryUnits.AreCompatible(ingredient.BaseUnit, unit))
            {
                return Fail<IReadOnlyList<MenuItemRecipeLineDto>>(
                    400,
                    $"Recipe unit '{unit}' is incompatible with '{ingredient.Name}' base unit '{ingredient.BaseUnit}'.");
            }

            var dedupeKey = $"{line.VariantId?.ToString("N") ?? "base"}:{line.InventoryItemId:N}";
            if (!seenKeys.Add(dedupeKey))
            {
                return Fail<IReadOnlyList<MenuItemRecipeLineDto>>(400, $"Duplicate ingredient '{ingredient.Name}' in recipe.");
            }

            normalizedLines.Add(line with { Unit = unit });
        }

        var saved = await _repository.ReplaceMenuItemRecipeAsync(tenantId, menuItemId, normalizedLines, cancellationToken);
        return Ok(200, saved);
    }

    private async Task<InventoryResult<UpsertInventoryItemRequest>> ValidateAndNormalizeItemAsync(
        Guid tenantId,
        UpsertInventoryItemRequest request,
        Guid? excludeItemId,
        CancellationToken cancellationToken)
    {
        var name = request.Name?.Trim() ?? string.Empty;
        if (string.IsNullOrWhiteSpace(name))
        {
            return Fail<UpsertInventoryItemRequest>(400, "Ingredient name is required.");
        }

        var store = string.IsNullOrWhiteSpace(request.StoreCategory)
            ? "Dry Store"
            : request.StoreCategory.Trim();

        var unit = InventoryUnits.Normalize(request.BaseUnit);
        if (unit is null)
        {
            return Fail<UpsertInventoryItemRequest>(400, "Unit must be kg, g, l, ml, or pcs.");
        }

        var sku = NormalizeOptional(request.Sku);
        if (sku is not null && await _repository.SkuExistsAsync(tenantId, sku, excludeItemId, cancellationToken))
        {
            return Fail<UpsertInventoryItemRequest>(409, $"SKU '{sku}' is already in use.");
        }

        if (request.DefaultSupplierId is Guid supplierId &&
            await _repository.GetSupplierByIdAsync(tenantId, supplierId, cancellationToken) is null)
        {
            return Fail<UpsertInventoryItemRequest>(404, "Selected default supplier was not found.");
        }

        return Ok(200, request with
        {
            Name = name,
            Sku = sku,
            StoreCategory = store,
            BaseUnit = unit
        });
    }

    private static UpsertInventorySupplierRequest NormalizeSupplierRequest(
        UpsertInventorySupplierRequest req,
        string name) =>
        req with
        {
            Name = name,
            ContactName = NormalizeOptional(req.ContactName),
            Phone = NormalizeOptional(req.Phone),
            Email = NormalizeOptional(req.Email),
            GstNumber = NormalizeOptional(req.GstNumber)?.ToUpperInvariant()
        };

    private static string? NormalizeOptional(string? value) =>
        string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    private static InventoryResult<T> Ok<T>(int statusCode, T data) => new(true, statusCode, Data: data);
    private static InventoryResult<T> Fail<T>(int statusCode, string message) => new(false, statusCode, message);
}
