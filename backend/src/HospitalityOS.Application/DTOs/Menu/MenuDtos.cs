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
    DateTimeOffset UpdatedAt,
    string? DefaultTaxCategory = null,
    int? DefaultPrepMinutes = null,
    IReadOnlyList<CategoryKitchenDto>? Kitchens = null);

/// <summary>The station that cooks a category at one outlet, for dishes whose own station is not at that outlet.</summary>
public sealed record CategoryKitchenDto(Guid OutletId, Guid StationId);

/// <summary>What a new dish in the category starts with. Null values mean none is set.</summary>
public sealed record CategoryDefaultsRequest(string? TaxCategory, int? PrepMinutes, IReadOnlyList<CategoryKitchenDto>? Kitchens);

public sealed record UpsertMenuCategoryRequest(
    string Name,
    string? Slug = null,
    string? Description = null,
    int SortOrder = 0,
    bool IsActive = true,
    // Null (an older screen) leaves the saved defaults as they are.
    CategoryDefaultsRequest? Defaults = null);

public sealed record CategorySortOrderItem(
    Guid CategoryId,
    int SortOrder);

public sealed record ReorderMenuCategoriesRequest(
    IReadOnlyList<CategorySortOrderItem> Items);

/// <summary>A price for takeaway or delivery, at one outlet or, without an outlet, at all of them.</summary>
public sealed record OrderPriceDto(Guid? OutletId, string OrderType, decimal Price);

public sealed record MenuItemVariantDto(
    Guid Id,
    Guid TenantId,
    Guid MenuItemId,
    string Name,
    decimal Price,
    decimal CostPrice,
    string? Sku,
    int SortOrder,
    bool IsAvailable,
    IReadOnlyList<OrderPriceDto>? OrderPrices = null);

public sealed record UpsertMenuItemVariantRequest(
    string Name,
    decimal Price,
    decimal CostPrice = 0,
    string? Sku = null,
    int SortOrder = 0,
    bool IsAvailable = true,
    Guid? Id = null,
    // Null leaves the saved prices as they are. An empty list clears them.
    IReadOnlyList<OrderPriceDto>? OrderPrices = null);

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
    IReadOnlyList<ComboItemDto>? ComboItems = null,
    // Empty when the dish is sold in sizes, which have their own.
    IReadOnlyList<OrderPriceDto>? OrderPrices = null,
    IReadOnlyList<Guid>? TimedMenuIds = null,
    // When a sold out dish comes back by itself, at the outlet asked about or everywhere.
    DateTimeOffset? BackInStockAt = null);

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
    IReadOnlyList<ComboItemRequest>? ComboItems = null,
    // Null leaves these two as they are. An empty list clears them.
    IReadOnlyList<OrderPriceDto>? OrderPrices = null,
    IReadOnlyList<Guid>? TimedMenuIds = null);

/// <summary>Whether a dish is sold at an outlet and what it costs there. A null price is the usual one.</summary>
public sealed record BulkOutletSetting(Guid OutletId, bool IsEnabled, decimal? PriceOverride);

/// <summary>
/// One dish from a bulk list. Row is its line in the person's list; CategoryName replaces the dish's CategoryId.
/// With Dish.ExpectedUpdatedAt set, the list changes the dish with this Id. Otherwise it adds one, with this Id when given, so that a
/// combo in the same list can name it.
/// </summary>
public sealed record BulkAddDish(
    int Row, string CategoryName, UpsertMenuItemRequest Dish, Guid? Id = null, IReadOnlyList<BulkOutletSetting>? Outlets = null);

/// <summary>CheckOnly reports problems without saving anything.</summary>
public sealed record BulkAddDishesRequest(IReadOnlyList<BulkAddDish> Dishes, bool CheckOnly = false);

public sealed record BulkAddProblem(int Row, string Message);

/// <summary>Nothing is saved while any row has a problem.</summary>
public sealed record BulkAddDishesResult(
    int SavedCount,
    IReadOnlyList<string> NewCategories,
    IReadOnlyList<BulkAddProblem> Problems,
    IReadOnlyList<Guid>? DishIds = null,
    IReadOnlyList<Guid>? NewCategoryIds = null);

/// <summary>Takes a bulk list back: Added and the empty CategoryIds go, and Changed go back to what they were.</summary>
public sealed record UndoBulkRequest(
    IReadOnlyList<BulkEditDish>? Added = null, IReadOnlyList<Guid>? CategoryIds = null, IReadOnlyList<BulkAddDish>? Changed = null);

/// <summary>A dish to add or change, with its outlet settings. IsNew decides which.</summary>
public sealed record MenuListDish(Guid Id, bool IsNew, UpsertMenuItemRequest Dish, IReadOnlyList<BulkOutletSetting> Outlets);

/// <summary>Everything one bulk list does to the menu, saved together or not at all.</summary>
public sealed record MenuListChange(
    IReadOnlyList<NewMenuCategory> Categories, IReadOnlyList<MenuListDish> Dishes,
    IReadOnlyList<BulkEditDish> Remove, IReadOnlyList<Guid> RemoveCategories);

public sealed record NewMenuCategory(Guid Id, string Name, string Slug, int SortOrder);

/// <summary>ExpectedUpdatedAt is the version the person saw, so an edit never lands on a dish that changed since.</summary>
public sealed record BulkEditDish(Guid Id, DateTimeOffset ExpectedUpdatedAt);

/// <summary>
/// Kind is "percent" or "amount". RoundTo is the nearest rupee step, or 0 to keep paise. OrderType "takeaway" or "delivery" changes
/// that price for every outlet, starting from the usual price where a dish has none; null changes the usual price.
/// </summary>
public sealed record BulkPriceChange(string Kind, decimal Value, decimal RoundTo = 0, string? OrderType = null);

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
    decimal? PackingCharge = null,
    string? TaxCategory = null,
    string? DietaryType = null);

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
    string? Reason = null,
    // When a dish marked sold out comes back by itself: "hour", "tomorrow", or null for when someone restores it.
    string? Until = null);

public sealed record ToggleOutletAvailabilityRequest(
    bool IsAvailable,
    string? Reason = null,
    string? Until = null);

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
