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
    IReadOnlyList<ModifierOptionDto> Options,
    Guid? SharedGroupId = null);

public sealed record UpsertModifierGroupRequest(
    string Name,
    int MinSelections = 0,
    int MaxSelections = 1,
    int SortOrder = 0,
    IReadOnlyList<UpsertModifierOptionRequest>? Options = null,
    Guid? Id = null,
    // Set: the name, limits and options come from the shared group, whatever this request says. Null: the dish's own group.
    Guid? SharedGroupId = null);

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
    bool IsOpenPrice = false,
    string? HsnCode = null,
    decimal PackingCharge = 0m,
    IReadOnlyList<ComboItemDto>? ComboItems = null);

public sealed record ComboItemDto(Guid MenuItemId, string ItemName, Guid? VariantId, string? VariantName, int Quantity);

public sealed record ComboItemRequest(Guid MenuItemId, Guid? VariantId = null, int Quantity = 1);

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
    bool? IsOpenPrice = null,
    // Null leaves these three as they are too. An empty code or list clears them.
    string? HsnCode = null,
    decimal? PackingCharge = null,
    IReadOnlyList<ComboItemRequest>? ComboItems = null);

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

/// <summary>ExpectedUpdatedAt is the version the person saw, so an edit never lands on a dish that changed since.</summary>
public sealed record BulkEditDish(Guid Id, DateTimeOffset ExpectedUpdatedAt);

/// <summary>Kind is "percent" or "amount". RoundTo is the nearest rupee step, or 0 to keep paise.</summary>
public sealed record BulkPriceChange(string Kind, decimal Value, decimal RoundTo = 0);

/// <summary>Only the values that are set change. OutletId limits IsAvailable to one outlet. CheckOnly saves nothing.</summary>
public sealed record BulkEditDishesRequest(
    IReadOnlyList<BulkEditDish> Dishes,
    Guid? CategoryId = null,
    Guid? StationId = null,
    BulkPriceChange? PriceChange = null,
    bool? IsAvailable = null,
    Guid? OutletId = null,
    string? Reason = null,
    bool CheckOnly = false,
    string? HsnCode = null,
    decimal? PackingCharge = null);

/// <summary>A base price, or a variant's price when VariantId is set.</summary>
public sealed record BulkNewPrice(Guid DishId, Guid? VariantId, string Name, decimal OldPrice, decimal NewPrice);

public sealed record BulkEditProblem(Guid DishId, string Message);

/// <summary>Nothing is saved while any dish has a problem.</summary>
public sealed record BulkEditDishesResult(
    int SavedCount,
    IReadOnlyList<BulkNewPrice> Prices,
    IReadOnlyList<BulkEditProblem> Problems);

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
