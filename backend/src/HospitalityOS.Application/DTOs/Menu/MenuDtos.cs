namespace HospitalityOS.Application.DTOs.Menu;

public sealed record OutletDto(
    Guid Id,
    Guid TenantId,
    string Name,
    string? Code,
    bool IsActive,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt);

public sealed record UpsertOutletRequest(
    string Name,
    string? Code = null,
    bool IsActive = true);

public sealed record KitchenStationDto(
    Guid Id,
    Guid TenantId,
    Guid? OutletId,
    string Name,
    int SortOrder,
    bool IsActive,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt);

public sealed record UpsertKitchenStationRequest(
    string Name,
    Guid? OutletId = null,
    int SortOrder = 0,
    bool IsActive = true);

public sealed record MenuCategoryDto(
    Guid Id,
    Guid TenantId,
    string Name,
    string Slug,
    string? Description,
    int SortOrder,
    bool IsActive,
    DateTimeOffset? ArchivedAt,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt);

public sealed record UpsertMenuCategoryRequest(
    string Name,
    string? Slug = null,
    string? Description = null,
    int SortOrder = 0,
    bool IsActive = true);

public sealed record CategorySortOrderItem(
    Guid CategoryId,
    int SortOrder);

public sealed record ReorderMenuCategoriesRequest(
    IReadOnlyList<CategorySortOrderItem> Items);

public sealed record MenuItemVariantDto(
    Guid Id,
    Guid TenantId,
    Guid MenuItemId,
    string Name,
    decimal Price,
    decimal CostPrice,
    string? Sku,
    int SortOrder,
    bool IsAvailable);

public sealed record UpsertMenuItemVariantRequest(
    string Name,
    decimal Price,
    decimal CostPrice = 0,
    string? Sku = null,
    int SortOrder = 0,
    bool IsAvailable = true,
    Guid? Id = null);

public sealed record ModifierOptionDto(
    Guid Id,
    Guid TenantId,
    Guid ModifierGroupId,
    string Name,
    decimal Price,
    string DietaryType,
    bool IsAvailable,
    int SortOrder);

public sealed record UpsertModifierOptionRequest(
    string Name,
    decimal Price = 0,
    string DietaryType = "veg",
    bool IsAvailable = true,
    int SortOrder = 0,
    Guid? Id = null);

public sealed record ModifierGroupDto(
    Guid Id,
    Guid TenantId,
    Guid MenuItemId,
    string Name,
    int MinSelections,
    int MaxSelections,
    int SortOrder,
    IReadOnlyList<ModifierOptionDto> Options);

public sealed record UpsertModifierGroupRequest(
    string Name,
    int MinSelections = 0,
    int MaxSelections = 1,
    int SortOrder = 0,
    IReadOnlyList<UpsertModifierOptionRequest>? Options = null,
    Guid? Id = null);

public sealed record OutletMenuItemOverrideDto(
    Guid Id,
    Guid TenantId,
    Guid OutletId,
    Guid MenuItemId,
    bool IsEnabled,
    bool IsAvailable,
    decimal? PriceOverride,
    Guid? UpdatedBy,
    DateTimeOffset UpdatedAt);

public sealed record UpsertOutletMenuItemRequest(
    bool IsEnabled = true,
    bool IsAvailable = true,
    decimal? PriceOverride = null,
    string? Reason = null);

public sealed record MenuItemDto(
    Guid Id,
    Guid TenantId,
    Guid CategoryId,
    string CategoryName,
    Guid? StationId,
    string? StationName,
    string Name,
    string? ShortCode,
    string? Description,
    string? ImageUrl,
    string DietaryType,
    bool IsBestseller,
    bool IsAvailable,
    decimal BasePrice,
    decimal CostPrice,
    int PrepTimeMinutes,
    string TaxCategory,
    DateTimeOffset? ArchivedAt,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt,
    IReadOnlyList<MenuItemVariantDto> Variants,
    IReadOnlyList<ModifierGroupDto> ModifierGroups,
    IReadOnlyList<OutletMenuItemOverrideDto> OutletOverrides,
    decimal EffectivePrice = 0m,
    bool EffectiveAvailable = true,
    bool IsOpenPrice = false);

public sealed record UpsertMenuItemRequest(
    Guid CategoryId,
    Guid? StationId,
    string Name,
    string? ShortCode,
    string? Description,
    string? ImageUrl,
    string DietaryType,
    bool IsBestseller,
    bool IsAvailable,
    decimal BasePrice,
    decimal CostPrice,
    int PrepTimeMinutes,
    string TaxCategory,
    IReadOnlyList<UpsertMenuItemVariantRequest>? Variants = null,
    IReadOnlyList<UpsertModifierGroupRequest>? ModifierGroups = null,
    DateTimeOffset? ExpectedUpdatedAt = null,
    IReadOnlyList<Guid>? DeleteChildIds = null,
    // Null (an older screen) leaves the saved setting as it is.
    bool? IsOpenPrice = null);

/// <summary>One dish from a bulk list. Row is its line in the person's list; CategoryName replaces the dish's CategoryId.</summary>
public sealed record BulkAddDish(int Row, string CategoryName, UpsertMenuItemRequest Dish);

/// <summary>CheckOnly reports problems without saving anything.</summary>
public sealed record BulkAddDishesRequest(IReadOnlyList<BulkAddDish> Dishes, bool CheckOnly = false);

public sealed record BulkAddProblem(int Row, string Message);

/// <summary>Nothing is saved while any row has a problem.</summary>
public sealed record BulkAddDishesResult(
    int SavedCount,
    IReadOnlyList<string> NewCategories,
    IReadOnlyList<BulkAddProblem> Problems);

public sealed record NewMenuCategory(Guid Id, string Name, string Slug, int SortOrder);

public sealed record ToggleMenuAvailabilityRequest(
    bool IsAvailable,
    Guid? OutletId = null,
    Guid? VariantId = null,
    string? Reason = null);

public sealed record ToggleOutletAvailabilityRequest(
    bool IsAvailable,
    string? Reason = null);

public sealed record MenuAvailabilityLogDto(
    Guid Id,
    Guid TenantId,
    Guid? OutletId,
    Guid MenuItemId,
    Guid? VariantId,
    bool PreviousAvailable,
    bool NewAvailable,
    string? Reason,
    Guid? ChangedBy,
    DateTimeOffset ChangedAt);

public sealed record MenuResult<T>(
    bool Succeeded,
    int StatusCode,
    string? ErrorMessage = null,
    T? Data = default);
