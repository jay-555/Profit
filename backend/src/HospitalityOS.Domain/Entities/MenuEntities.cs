namespace HospitalityOS.Domain.Entities;

public sealed class Outlet
{
    public Guid Id { get; set; }
    public Guid TenantId { get; set; }
    public string Name { get; set; } = string.Empty;
    public string? Code { get; set; }
    public bool IsActive { get; set; } = true;
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
}

public sealed class KitchenStation
{
    public Guid Id { get; set; }
    public Guid TenantId { get; set; }
    public Guid? OutletId { get; set; }
    public string Name { get; set; } = string.Empty;
    public int SortOrder { get; set; }
    public bool IsActive { get; set; } = true;
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
}

public sealed class MenuCategory
{
    public Guid Id { get; set; }
    public Guid TenantId { get; set; }
    public string Name { get; set; } = string.Empty;
    public string Slug { get; set; } = string.Empty;
    public string? Description { get; set; }
    public int SortOrder { get; set; }
    public bool IsActive { get; set; } = true;
    public DateTimeOffset? ArchivedAt { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
}

public sealed class MenuItem
{
    public Guid Id { get; set; }
    public Guid TenantId { get; set; }
    public Guid CategoryId { get; set; }
    public Guid? StationId { get; set; }
    public string Name { get; set; } = string.Empty;
    public string? ShortCode { get; set; }
    public string? Description { get; set; }
    public string? ImageUrl { get; set; }
    public string DietaryType { get; set; } = "veg";
    public bool IsBestseller { get; set; }
    public bool IsAvailable { get; set; } = true;
    public decimal BasePrice { get; set; }
    /// <summary>The price is not fixed: staff enter it each time the dish is ordered.</summary>
    public bool IsOpenPrice { get; set; }
    public decimal CostPrice { get; set; }
    public int PrepTimeMinutes { get; set; } = 15;
    public string TaxCategory { get; set; } = "food";
    public DateTimeOffset? ArchivedAt { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
}

public sealed class MenuItemVariant
{
    public Guid Id { get; set; }
    public Guid TenantId { get; set; }
    public Guid MenuItemId { get; set; }
    public string Name { get; set; } = string.Empty;
    public decimal Price { get; set; }
    public decimal CostPrice { get; set; }
    public string? Sku { get; set; }
    public int SortOrder { get; set; }
    public bool IsAvailable { get; set; } = true;
}

public sealed class ModifierGroup
{
    public Guid Id { get; set; }
    public Guid TenantId { get; set; }
    public Guid MenuItemId { get; set; }
    public string Name { get; set; } = string.Empty;
    public int MinSelections { get; set; }
    public int MaxSelections { get; set; } = 1;
    public int SortOrder { get; set; }
}

public sealed class ModifierOption
{
    public Guid Id { get; set; }
    public Guid TenantId { get; set; }
    public Guid ModifierGroupId { get; set; }
    public string Name { get; set; } = string.Empty;
    public decimal Price { get; set; }
    public string DietaryType { get; set; } = "veg";
    public bool IsAvailable { get; set; } = true;
    public int SortOrder { get; set; }
}

public sealed class OutletMenuItem
{
    public Guid Id { get; set; }
    public Guid TenantId { get; set; }
    public Guid OutletId { get; set; }
    public Guid MenuItemId { get; set; }
    public bool IsEnabled { get; set; } = true;
    public bool IsAvailable { get; set; } = true;
    public decimal? PriceOverride { get; set; }
    public Guid? UpdatedBy { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
}

public sealed class MenuAvailabilityLog
{
    public Guid Id { get; set; }
    public Guid TenantId { get; set; }
    public Guid? OutletId { get; set; }
    public Guid MenuItemId { get; set; }
    public Guid? VariantId { get; set; }
    public bool PreviousAvailable { get; set; }
    public bool NewAvailable { get; set; }
    public string? Reason { get; set; }
    public Guid? ChangedBy { get; set; }
    public DateTimeOffset ChangedAt { get; set; }
}
