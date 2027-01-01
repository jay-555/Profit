using HospitalityOS.Application.DTOs.Menu;

namespace HospitalityOS.Application.Abstractions.Menu;

public interface IMenuRepository
{
    Task<IReadOnlyList<OutletDto>> GetOutletsAsync(Guid tenantId, CancellationToken cancellationToken = default);
    Task<OutletDto?> GetOutletByIdAsync(Guid tenantId, Guid outletId, CancellationToken cancellationToken = default);
    Task<bool> OutletCodeExistsAsync(Guid tenantId, string code, Guid? excludeOutletId = null, CancellationToken cancellationToken = default);
    Task<OutletDto> CreateOutletAsync(Guid tenantId, UpsertOutletRequest request, CancellationToken cancellationToken = default);
    Task<OutletDto?> UpdateOutletAsync(Guid tenantId, Guid outletId, UpsertOutletRequest request, CancellationToken cancellationToken = default);

    Task<IReadOnlyList<KitchenStationDto>> GetKitchenStationsAsync(Guid tenantId, Guid? outletId = null, CancellationToken cancellationToken = default);
    Task<KitchenStationDto?> GetKitchenStationByIdAsync(Guid tenantId, Guid stationId, CancellationToken cancellationToken = default);
    Task<bool> KitchenStationNameExistsAsync(Guid tenantId, Guid? outletId, string name, Guid? excludeStationId = null, CancellationToken cancellationToken = default);
    Task<KitchenStationDto> CreateKitchenStationAsync(Guid tenantId, UpsertKitchenStationRequest request, CancellationToken cancellationToken = default);
    Task<KitchenStationDto?> UpdateKitchenStationAsync(Guid tenantId, Guid stationId, UpsertKitchenStationRequest request, CancellationToken cancellationToken = default);
    Task<int> CountDishesAtStationAsync(Guid tenantId, Guid stationId, CancellationToken cancellationToken = default);
    Task<bool> DeleteKitchenStationAsync(Guid tenantId, Guid stationId, CancellationToken cancellationToken = default);

    Task<IReadOnlyList<MenuCategoryDto>> GetCategoriesAsync(Guid tenantId, bool includeArchived = false, CancellationToken cancellationToken = default);
    Task<MenuCategoryDto?> GetCategoryByIdAsync(Guid tenantId, Guid categoryId, CancellationToken cancellationToken = default);
    Task<bool> CategorySlugExistsAsync(Guid tenantId, string slug, Guid? excludeCategoryId = null, CancellationToken cancellationToken = default);
    Task<MenuCategoryDto> CreateCategoryAsync(Guid tenantId, UpsertMenuCategoryRequest request, string normalizedSlug, CancellationToken cancellationToken = default);
    Task<MenuCategoryDto?> UpdateCategoryAsync(Guid tenantId, Guid categoryId, UpsertMenuCategoryRequest request, string normalizedSlug, CancellationToken cancellationToken = default);
    Task<IReadOnlyList<MenuCategoryDto>> ReorderCategoriesAsync(Guid tenantId, IReadOnlyList<CategorySortOrderItem> items, CancellationToken cancellationToken = default);
    Task<MenuCategoryDto?> SetCategoryArchivedAsync(Guid tenantId, Guid categoryId, bool archived, CancellationToken cancellationToken = default);
    Task<bool> CategoryHasActiveItemsAsync(Guid tenantId, Guid categoryId, CancellationToken cancellationToken = default);
    Task<bool> CategoryHasItemsAsync(Guid tenantId, Guid categoryId, CancellationToken cancellationToken = default);
    Task<bool> DeleteCategoryAsync(Guid tenantId, Guid categoryId, CancellationToken cancellationToken = default);

    Task<IReadOnlyList<MenuItemDto>> GetMenuItemsAsync(
        Guid tenantId,
        Guid? categoryId = null,
        Guid? outletId = null,
        bool includeArchived = false,
        string? dietaryType = null,
        bool only86 = false,
        string? search = null,
        CancellationToken cancellationToken = default);
    Task<MenuItemDto?> GetMenuItemByIdAsync(Guid tenantId, Guid itemId, CancellationToken cancellationToken = default);
    Task<bool> ShortCodeExistsAsync(Guid tenantId, string shortCode, Guid? excludeItemId = null, CancellationToken cancellationToken = default);
    Task<MenuItemDto> CreateMenuItemAsync(Guid tenantId, UpsertMenuItemRequest request, CancellationToken cancellationToken = default);
    /// <summary>Saves every category and dish together. Returns false, saving nothing, when the menu changed since it was checked.</summary>
    Task<bool> TryAddDishesAsync(Guid tenantId, IReadOnlyList<NewMenuCategory> categories, IReadOnlyList<UpsertMenuItemRequest> dishes, CancellationToken cancellationToken = default);
    /// <summary>Adds, changes and removes every dish together. Returns false, saving nothing, when the menu changed since it was checked.</summary>
    Task<bool> TrySaveListAsync(Guid tenantId, MenuListChange change, Guid? actorUserId, CancellationToken cancellationToken = default) =>
        change.Dishes.All(dish => dish.IsNew) && change.Remove.Count == 0
            ? TryAddDishesAsync(tenantId, change.Categories, change.Dishes.Select(dish => dish.Dish).ToArray(), cancellationToken)
            : throw new NotSupportedException();
    /// <summary>Applies a checked edit to every dish together. Returns false, saving nothing, when any dish changed since it was checked.</summary>
    Task<bool> TryEditDishesAsync(Guid tenantId, BulkEditDishesRequest request, IReadOnlyList<BulkNewPrice> prices, Guid? actorUserId, CancellationToken cancellationToken = default);
    Task<MenuItemDto?> UpdateMenuItemAsync(Guid tenantId, Guid itemId, UpsertMenuItemRequest request, CancellationToken cancellationToken = default);
    Task<MenuItemDto?> SetMenuItemArchivedAsync(Guid tenantId, Guid itemId, bool archived, CancellationToken cancellationToken = default);
    Task<bool> MenuItemHasDependenciesAsync(Guid tenantId, Guid itemId, CancellationToken cancellationToken = default) => Task.FromResult(false);
    /// <summary>The names of the combos that hold a dish.</summary>
    Task<IReadOnlyList<string>> GetCombosWithDishAsync(Guid tenantId, Guid itemId, CancellationToken cancellationToken = default) =>
        Task.FromResult<IReadOnlyList<string>>([]);
    Task<bool> DeleteMenuItemAsync(Guid tenantId, Guid itemId, CancellationToken cancellationToken = default);

    Task<OutletMenuItemOverrideDto> UpsertOutletMenuItemAsync(
        Guid tenantId,
        Guid outletId,
        Guid menuItemId,
        UpsertOutletMenuItemRequest request,
        Guid? actorUserId,
        CancellationToken cancellationToken = default);

    Task<MenuResult<MenuItemDto>> ToggleAvailabilityAsync(
        Guid tenantId,
        Guid menuItemId,
        ToggleMenuAvailabilityRequest request,
        Guid? actorUserId,
        CancellationToken cancellationToken = default);

    Task<IReadOnlyList<MenuAvailabilityLogDto>> GetAvailabilityLogsAsync(
        Guid tenantId,
        Guid menuItemId,
        CancellationToken cancellationToken = default);
}

public interface IMenuService
{
    Task<OutletDto?> GetActiveOutletAsync(Guid tenantId, Guid outletId, CancellationToken cancellationToken = default);
    Task<IReadOnlyList<OutletDto>> GetOutletsAsync(Guid tenantId, CancellationToken cancellationToken = default);
    Task<MenuResult<OutletDto>> CreateOutletAsync(Guid tenantId, UpsertOutletRequest request, CancellationToken cancellationToken = default);
    Task<MenuResult<OutletDto>> UpdateOutletAsync(Guid tenantId, Guid outletId, UpsertOutletRequest request, CancellationToken cancellationToken = default);

    Task<IReadOnlyList<KitchenStationDto>> GetKitchenStationsAsync(Guid tenantId, Guid? outletId = null, CancellationToken cancellationToken = default);
    Task<MenuResult<KitchenStationDto>> CreateKitchenStationAsync(Guid tenantId, UpsertKitchenStationRequest request, CancellationToken cancellationToken = default);
    Task<MenuResult<KitchenStationDto>> UpdateKitchenStationAsync(Guid tenantId, Guid stationId, UpsertKitchenStationRequest request, CancellationToken cancellationToken = default);
    Task<MenuResult<bool>> DeleteKitchenStationAsync(Guid tenantId, Guid stationId, bool leaveDishesWithoutStation = false, CancellationToken cancellationToken = default);

    Task<IReadOnlyList<MenuCategoryDto>> GetCategoriesAsync(Guid tenantId, bool includeArchived = false, CancellationToken cancellationToken = default);
    Task<MenuResult<MenuCategoryDto>> CreateCategoryAsync(Guid tenantId, UpsertMenuCategoryRequest request, CancellationToken cancellationToken = default);
    Task<MenuResult<MenuCategoryDto>> UpdateCategoryAsync(Guid tenantId, Guid categoryId, UpsertMenuCategoryRequest request, CancellationToken cancellationToken = default);
    Task<MenuResult<IReadOnlyList<MenuCategoryDto>>> ReorderCategoriesAsync(Guid tenantId, ReorderMenuCategoriesRequest request, CancellationToken cancellationToken = default);
    Task<MenuResult<MenuCategoryDto>> SetCategoryArchivedAsync(Guid tenantId, Guid categoryId, bool archived, CancellationToken cancellationToken = default);
    Task<MenuResult<bool>> DeleteCategoryAsync(Guid tenantId, Guid categoryId, CancellationToken cancellationToken = default);

    Task<IReadOnlyList<MenuItemDto>> GetMenuItemsAsync(
        Guid tenantId,
        Guid? categoryId = null,
        Guid? outletId = null,
        bool includeArchived = false,
        string? dietaryType = null,
        bool only86 = false,
        string? search = null,
        CancellationToken cancellationToken = default);
    Task<MenuResult<MenuItemDto>> GetMenuItemByIdAsync(Guid tenantId, Guid itemId, CancellationToken cancellationToken = default);
    Task<MenuResult<MenuItemDto>> CreateMenuItemAsync(Guid tenantId, UpsertMenuItemRequest request, CancellationToken cancellationToken = default);
    Task<MenuResult<BulkAddDishesResult>> BulkAddDishesAsync(Guid tenantId, BulkAddDishesRequest request, CancellationToken cancellationToken = default, Guid? actorUserId = null);
    Task<MenuResult<bool>> UndoBulkAsync(Guid tenantId, UndoBulkRequest request, Guid? actorUserId, CancellationToken cancellationToken = default);
    Task<MenuResult<BulkEditDishesResult>> BulkEditDishesAsync(Guid tenantId, BulkEditDishesRequest request, Guid? actorUserId, CancellationToken cancellationToken = default);
    Task<MenuResult<MenuItemDto>> UpdateMenuItemAsync(Guid tenantId, Guid itemId, UpsertMenuItemRequest request, CancellationToken cancellationToken = default);
    Task<MenuResult<MenuItemDto>> SetMenuItemArchivedAsync(Guid tenantId, Guid itemId, bool archived, CancellationToken cancellationToken = default);
    Task<MenuResult<bool>> DeleteMenuItemAsync(Guid tenantId, Guid itemId, CancellationToken cancellationToken = default);

    Task<MenuResult<OutletMenuItemOverrideDto>> UpsertOutletMenuItemAsync(
        Guid tenantId,
        Guid outletId,
        Guid menuItemId,
        UpsertOutletMenuItemRequest request,
        Guid? actorUserId,
        CancellationToken cancellationToken = default);

    Task<MenuResult<MenuItemDto>> ToggleAvailabilityAsync(
        Guid tenantId,
        Guid menuItemId,
        ToggleMenuAvailabilityRequest request,
        Guid? actorUserId,
        CancellationToken cancellationToken = default);

    Task<MenuResult<IReadOnlyList<MenuAvailabilityLogDto>>> GetAvailabilityLogsAsync(
        Guid tenantId,
        Guid menuItemId,
        CancellationToken cancellationToken = default);
}
