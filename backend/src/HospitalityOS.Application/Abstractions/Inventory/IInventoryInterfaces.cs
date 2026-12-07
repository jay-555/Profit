using HospitalityOS.Application.DTOs.Inventory;

namespace HospitalityOS.Application.Abstractions.Inventory;

public interface IInventoryRepository
{
    Task<IReadOnlyList<InventorySupplierDto>> GetSuppliersAsync(Guid tenantId, CancellationToken cancellationToken = default);
    Task<InventorySupplierDto?> GetSupplierByIdAsync(Guid tenantId, Guid supplierId, CancellationToken cancellationToken = default);
    Task<bool> SupplierNameExistsAsync(Guid tenantId, string name, Guid? excludeId = null, CancellationToken cancellationToken = default);
    Task<InventorySupplierDto> CreateSupplierAsync(Guid tenantId, UpsertInventorySupplierRequest request, CancellationToken cancellationToken = default);
    Task<InventorySupplierDto?> UpdateSupplierAsync(Guid tenantId, Guid supplierId, UpsertInventorySupplierRequest request, CancellationToken cancellationToken = default);

    Task<IReadOnlyList<InventoryItemDto>> GetItemsAsync(Guid tenantId, CancellationToken cancellationToken = default);
    Task<InventoryItemDto?> GetItemByIdAsync(Guid tenantId, Guid itemId, CancellationToken cancellationToken = default);
    Task<bool> SkuExistsAsync(Guid tenantId, string sku, Guid? excludeId = null, CancellationToken cancellationToken = default);
    Task<InventoryItemDto> CreateItemAsync(
        Guid tenantId,
        UpsertInventoryItemRequest request,
        Guid? initialOutletId = null,
        CancellationToken cancellationToken = default);
    Task<InventoryItemDto?> UpdateItemAsync(Guid tenantId, Guid itemId, UpsertInventoryItemRequest request, CancellationToken cancellationToken = default);

    Task<IReadOnlyList<OutletStockItemDto>> GetOutletStockAsync(
        Guid tenantId,
        Guid outletId,
        string? storeCategory = null,
        string? level = null,
        string? search = null,
        CancellationToken cancellationToken = default);

    Task<OutletStockItemDto?> UpdateOutletParAsync(
        Guid tenantId,
        Guid outletId,
        Guid itemId,
        decimal parLevel,
        decimal reorderPoint,
        CancellationToken cancellationToken = default);

    Task<InventoryResult<OutletStockItemDto>> ApplyInboundMovementAsync(
        Guid tenantId,
        Guid outletId,
        Guid itemId,
        decimal quantity,
        decimal unitCost,
        string movementType,
        string? referenceType,
        Guid? referenceId,
        string? reason,
        Guid? actorId,
        string idempotencyKey,
        CancellationToken cancellationToken = default);

    Task<InventoryResult<OutletStockItemDto>> ApplyAdjustmentMovementAsync(
        Guid tenantId,
        Guid outletId,
        Guid itemId,
        string movementType,
        decimal quantity,
        string reason,
        Guid? actorId,
        long? expectedVersion = null,
        CancellationToken cancellationToken = default);

    Task<IReadOnlyList<InventoryMovementDto>> GetMovementsAsync(
        Guid tenantId,
        Guid outletId,
        Guid? itemId = null,
        int limit = 100,
        CancellationToken cancellationToken = default);

    Task<IReadOnlyList<MenuItemRecipeLineDto>> GetRecipesAsync(
        Guid tenantId,
        Guid? menuItemId = null,
        CancellationToken cancellationToken = default);

    Task<IReadOnlyList<MenuItemRecipeLineDto>> ReplaceMenuItemRecipeAsync(
        Guid tenantId,
        Guid menuItemId,
        IReadOnlyList<RecipeIngredientInput> ingredients,
        CancellationToken cancellationToken = default);
}

public interface IInventoryService
{
    Task<IReadOnlyList<InventorySupplierDto>> GetSuppliersAsync(Guid tenantId, CancellationToken cancellationToken = default);
    Task<InventoryResult<InventorySupplierDto>> CreateSupplierAsync(Guid tenantId, UpsertInventorySupplierRequest request, CancellationToken cancellationToken = default);
    Task<InventoryResult<InventorySupplierDto>> UpdateSupplierAsync(Guid tenantId, Guid supplierId, UpsertInventorySupplierRequest request, CancellationToken cancellationToken = default);

    Task<IReadOnlyList<InventoryItemDto>> GetItemsAsync(Guid tenantId, CancellationToken cancellationToken = default);
    Task<InventoryResult<InventoryItemDto>> CreateItemAsync(Guid tenantId, UpsertInventoryItemRequest request, Guid? activeOutletId = null, CancellationToken cancellationToken = default);
    Task<InventoryResult<InventoryItemDto>> UpdateItemAsync(Guid tenantId, Guid itemId, UpsertInventoryItemRequest request, CancellationToken cancellationToken = default);

    Task<IReadOnlyList<OutletStockItemDto>> GetOutletStockAsync(
        Guid tenantId,
        Guid outletId,
        string? storeCategory = null,
        string? level = null,
        string? search = null,
        CancellationToken cancellationToken = default);

    Task<InventoryResult<OutletStockItemDto>> UpdateOutletParAsync(
        Guid tenantId,
        Guid outletId,
        Guid itemId,
        UpdateOutletParRequest request,
        CancellationToken cancellationToken = default);

    Task<InventoryResult<OutletStockItemDto>> RestockAsync(
        Guid tenantId,
        Guid outletId,
        Guid itemId,
        RestockInventoryRequest request,
        Guid? actorId,
        CancellationToken cancellationToken = default);

    Task<InventoryResult<OutletStockItemDto>> AdjustStockAsync(
        Guid tenantId,
        Guid outletId,
        Guid itemId,
        AdjustInventoryRequest request,
        Guid? actorId,
        CancellationToken cancellationToken = default);

    Task<IReadOnlyList<InventoryMovementDto>> GetMovementsAsync(
        Guid tenantId,
        Guid outletId,
        Guid? itemId = null,
        int limit = 100,
        CancellationToken cancellationToken = default);

    Task<IReadOnlyList<MenuItemRecipeLineDto>> GetRecipesAsync(
        Guid tenantId,
        Guid? menuItemId = null,
        CancellationToken cancellationToken = default);

    Task<InventoryResult<IReadOnlyList<MenuItemRecipeLineDto>>> SaveMenuItemRecipeAsync(
        Guid tenantId,
        Guid menuItemId,
        SaveMenuItemRecipeRequest request,
        CancellationToken cancellationToken = default);
}
