namespace HospitalityOS.Domain.Entities;

public sealed class InventorySupplier
{
    public Guid Id { get; set; }
    public Guid TenantId { get; set; }
    public string Name { get; set; } = string.Empty;
    public string? ContactName { get; set; }
    public string? Phone { get; set; }
    public string? Email { get; set; }
    public string? GstNumber { get; set; }
    public bool IsActive { get; set; } = true;
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
}

public sealed class InventoryItem
{
    public Guid Id { get; set; }
    public Guid TenantId { get; set; }
    public string Name { get; set; } = string.Empty;
    public string? Sku { get; set; }
    public string StoreCategory { get; set; } = "Dry Store";
    public string BaseUnit { get; set; } = "kg";
    public Guid? DefaultSupplierId { get; set; }
    public bool IsActive { get; set; } = true;
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
}

public sealed class OutletInventoryBalance
{
    public Guid Id { get; set; }
    public Guid TenantId { get; set; }
    public Guid OutletId { get; set; }
    public Guid InventoryItemId { get; set; }
    public decimal QuantityOnHand { get; set; }
    public decimal ParLevel { get; set; }
    public decimal ReorderPoint { get; set; }
    public decimal AvgUnitCost { get; set; }
    public long Version { get; set; }
    public DateTimeOffset? LastRestockedAt { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
}

public sealed class InventoryMovement
{
    public Guid Id { get; set; }
    public Guid TenantId { get; set; }
    public Guid OutletId { get; set; }
    public Guid InventoryItemId { get; set; }
    public string MovementType { get; set; } = string.Empty;
    public decimal QuantityDelta { get; set; }
    public decimal BalanceAfter { get; set; }
    public decimal UnitCost { get; set; }
    public string? ReferenceType { get; set; }
    public Guid? ReferenceId { get; set; }
    public string? IdempotencyKey { get; set; }
    public string? Reason { get; set; }
    public Guid? ActorId { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
}

public sealed class MenuItemRecipe
{
    public Guid Id { get; set; }
    public Guid TenantId { get; set; }
    public Guid MenuItemId { get; set; }
    public Guid? VariantId { get; set; }
    public Guid InventoryItemId { get; set; }
    public decimal QuantityRequired { get; set; }
    public string Unit { get; set; } = "kg";
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
}
