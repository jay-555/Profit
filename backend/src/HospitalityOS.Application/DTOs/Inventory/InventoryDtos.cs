namespace HospitalityOS.Application.DTOs.Inventory;

public sealed record InventorySupplierDto(
    Guid Id,
    Guid TenantId,
    string Name,
    string? ContactName,
    string? Phone,
    string? Email,
    string? GstNumber,
    bool IsActive,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt);

public sealed record UpsertInventorySupplierRequest(
    string Name,
    string? ContactName = null,
    string? Phone = null,
    string? Email = null,
    string? GstNumber = null,
    bool IsActive = true);

public sealed record InventoryItemDto(
    Guid Id,
    Guid TenantId,
    string Name,
    string? Sku,
    string StoreCategory,
    string BaseUnit,
    Guid? DefaultSupplierId,
    string? DefaultSupplierName,
    bool IsActive,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt);

public sealed record UpsertInventoryItemRequest(
    string Name,
    string? Sku = null,
    string StoreCategory = "Dry Store",
    string BaseUnit = "kg",
    Guid? DefaultSupplierId = null,
    bool IsActive = true,
    decimal? InitialParLevel = null,
    decimal? InitialReorderPoint = null);

public sealed record OutletStockItemDto(
    Guid InventoryItemId,
    Guid TenantId,
    Guid OutletId,
    string Name,
    string? Sku,
    string StoreCategory,
    string BaseUnit,
    string? SupplierName,
    decimal QuantityOnHand,
    decimal ParLevel,
    decimal ReorderPoint,
    decimal AvgUnitCost,
    decimal Valuation,
    string StockLevel,
    DateTimeOffset? LastRestockedAt,
    DateTimeOffset? UpdatedAt,
    long Version = 0);

public sealed record UpdateOutletParRequest(
    decimal ParLevel,
    decimal ReorderPoint);

public sealed record RestockInventoryRequest(
    decimal Quantity,
    decimal UnitCost,
    string MovementType = "restock",
    string? ReferenceType = null,
    Guid? ReferenceId = null,
    string? Reason = null,
    string? IdempotencyKey = null);

public sealed record AdjustInventoryRequest(
    string MovementType,
    decimal Quantity,
    string Reason,
    long? ExpectedVersion = null);

public sealed record InventoryMovementDto(
    Guid Id,
    Guid TenantId,
    Guid OutletId,
    Guid InventoryItemId,
    string ItemName,
    string BaseUnit,
    string MovementType,
    decimal QuantityDelta,
    decimal BalanceAfter,
    decimal UnitCost,
    string? ReferenceType,
    Guid? ReferenceId,
    string? Reason,
    Guid? ActorId,
    DateTimeOffset CreatedAt);

public sealed record MenuItemRecipeLineDto(
    Guid Id,
    Guid MenuItemId,
    Guid? VariantId,
    Guid InventoryItemId,
    string IngredientName,
    decimal QuantityRequired,
    string Unit,
    decimal EstimatedUnitCost);

public sealed record RecipeIngredientInput(
    Guid InventoryItemId,
    decimal QuantityRequired,
    string? Unit = null,
    Guid? VariantId = null);

public sealed record SaveMenuItemRecipeRequest(
    IReadOnlyList<RecipeIngredientInput> Ingredients);

public sealed record InventoryResult<T>(
    bool Succeeded,
    int StatusCode,
    string? ErrorMessage = null,
    T? Data = default);
