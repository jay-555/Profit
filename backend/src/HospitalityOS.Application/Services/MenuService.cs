using System.Text.RegularExpressions;
using HospitalityOS.Application.Abstractions.Menu;
using HospitalityOS.Application.DTOs.Menu;
using HospitalityOS.Domain.Constants;

namespace HospitalityOS.Application.Services;

public sealed partial class MenuService : IMenuService
{
    private readonly IMenuRepository _repository;

    public MenuService(IMenuRepository repository)
    {
        _repository = repository;
    }

    public async Task<OutletDto?> GetActiveOutletAsync(Guid tenantId, Guid outletId, CancellationToken cancellationToken = default)
    {
        var outlet = await _repository.GetOutletByIdAsync(tenantId, outletId, cancellationToken);
        return outlet is { IsActive: true } && outlet.TenantId == tenantId && outlet.Id == outletId ? outlet : null;
    }

    public Task<IReadOnlyList<OutletDto>> GetOutletsAsync(Guid tenantId, CancellationToken cancellationToken = default) =>
        _repository.GetOutletsAsync(tenantId, cancellationToken);

    public async Task<MenuResult<OutletDto>> CreateOutletAsync(
        Guid tenantId,
        UpsertOutletRequest request,
        CancellationToken cancellationToken = default)
    {
        var name = request.Name?.Trim() ?? string.Empty;
        if (string.IsNullOrWhiteSpace(name))
        {
            return Fail<OutletDto>(400, "Outlet name is required.");
        }

        var code = NormalizeOptional(request.Code);
        if (code is not null && await _repository.OutletCodeExistsAsync(tenantId, code, null, cancellationToken))
        {
            return Fail<OutletDto>(409, $"An outlet with code '{code}' already exists.");
        }

        var created = await _repository.CreateOutletAsync(
            tenantId,
            request with { Name = name, Code = code },
            cancellationToken);
        return Ok(201, created);
    }

    public async Task<MenuResult<OutletDto>> UpdateOutletAsync(
        Guid tenantId,
        Guid outletId,
        UpsertOutletRequest request,
        CancellationToken cancellationToken = default)
    {
        var name = request.Name?.Trim() ?? string.Empty;
        if (string.IsNullOrWhiteSpace(name))
        {
            return Fail<OutletDto>(400, "Outlet name is required.");
        }

        var existing = await _repository.GetOutletByIdAsync(tenantId, outletId, cancellationToken);
        if (existing is null)
        {
            return Fail<OutletDto>(404, "Outlet not found.");
        }

        var code = NormalizeOptional(request.Code);
        if (code is not null && await _repository.OutletCodeExistsAsync(tenantId, code, outletId, cancellationToken))
        {
            return Fail<OutletDto>(409, $"An outlet with code '{code}' already exists.");
        }

        var updated = await _repository.UpdateOutletAsync(
            tenantId,
            outletId,
            request with { Name = name, Code = code },
            cancellationToken);
        return updated is null ? Fail<OutletDto>(404, "Outlet not found.") : Ok(200, updated);
    }

    public Task<IReadOnlyList<KitchenStationDto>> GetKitchenStationsAsync(
        Guid tenantId,
        Guid? outletId = null,
        CancellationToken cancellationToken = default) =>
        _repository.GetKitchenStationsAsync(tenantId, outletId, cancellationToken);

    public async Task<MenuResult<KitchenStationDto>> CreateKitchenStationAsync(
        Guid tenantId,
        UpsertKitchenStationRequest request,
        CancellationToken cancellationToken = default)
    {
        var name = request.Name?.Trim() ?? string.Empty;
        if (string.IsNullOrWhiteSpace(name))
        {
            return Fail<KitchenStationDto>(400, "Station name is required.");
        }

        if (request.OutletId is Guid outletId &&
            await _repository.GetOutletByIdAsync(tenantId, outletId, cancellationToken) is null)
        {
            return Fail<KitchenStationDto>(404, "Outlet not found.");
        }

        if (await _repository.KitchenStationNameExistsAsync(tenantId, request.OutletId, name, null, cancellationToken))
        {
            return Fail<KitchenStationDto>(409, $"A kitchen station named '{name}' already exists for this scope.");
        }

        var created = await _repository.CreateKitchenStationAsync(
            tenantId,
            request with { Name = name },
            cancellationToken);
        return Ok(201, created);
    }

    public async Task<MenuResult<KitchenStationDto>> UpdateKitchenStationAsync(
        Guid tenantId,
        Guid stationId,
        UpsertKitchenStationRequest request,
        CancellationToken cancellationToken = default)
    {
        var name = request.Name?.Trim() ?? string.Empty;
        if (string.IsNullOrWhiteSpace(name))
        {
            return Fail<KitchenStationDto>(400, "Station name is required.");
        }

        if (await _repository.GetKitchenStationByIdAsync(tenantId, stationId, cancellationToken) is null)
        {
            return Fail<KitchenStationDto>(404, "Kitchen station not found.");
        }

        if (request.OutletId is Guid outletId &&
            await _repository.GetOutletByIdAsync(tenantId, outletId, cancellationToken) is null)
        {
            return Fail<KitchenStationDto>(404, "Outlet not found.");
        }

        if (await _repository.KitchenStationNameExistsAsync(tenantId, request.OutletId, name, stationId, cancellationToken))
        {
            return Fail<KitchenStationDto>(409, $"A kitchen station named '{name}' already exists for this scope.");
        }

        var updated = await _repository.UpdateKitchenStationAsync(
            tenantId,
            stationId,
            request with { Name = name },
            cancellationToken);
        return updated is null ? Fail<KitchenStationDto>(404, "Kitchen station not found.") : Ok(200, updated);
    }

    public async Task<MenuResult<bool>> DeleteKitchenStationAsync(
        Guid tenantId,
        Guid stationId,
        bool leaveDishesWithoutStation = false,
        CancellationToken cancellationToken = default)
    {
        if (!leaveDishesWithoutStation &&
            await _repository.CountDishesAtStationAsync(tenantId, stationId, cancellationToken) is var dishes and > 0)
        {
            return Fail<bool>(409, dishes == 1
                ? "1 dish uses this station. It cannot be sent to the kitchen without one."
                : $"{dishes} dishes use this station. They cannot be sent to the kitchen without one.");
        }

        var deleted = await _repository.DeleteKitchenStationAsync(tenantId, stationId, cancellationToken);
        return deleted ? Ok(204, true) : Fail<bool>(404, "Kitchen station not found.");
    }

    public Task<IReadOnlyList<MenuCategoryDto>> GetCategoriesAsync(
        Guid tenantId,
        bool includeArchived = false,
        CancellationToken cancellationToken = default) =>
        _repository.GetCategoriesAsync(tenantId, includeArchived, cancellationToken);

    public async Task<MenuResult<MenuCategoryDto>> CreateCategoryAsync(
        Guid tenantId,
        UpsertMenuCategoryRequest request,
        CancellationToken cancellationToken = default)
    {
        var name = request.Name?.Trim() ?? string.Empty;
        if (string.IsNullOrWhiteSpace(name))
        {
            return Fail<MenuCategoryDto>(400, "Category name is required.");
        }

        if (await CategoryNameExistsAsync(tenantId, name, null, cancellationToken))
        {
            return Fail<MenuCategoryDto>(409, $"A category named '{name}' already exists.");
        }

        var slug = CategorySlug(request.Slug, name) ?? $"category-{Guid.NewGuid():N}";
        if (await _repository.CategorySlugExistsAsync(tenantId, slug, null, cancellationToken))
        {
            return Fail<MenuCategoryDto>(409, $"A category with slug '{slug}' already exists.");
        }

        var (defaultsProblem, defaults) = await CategoryDefaultsAsync(tenantId, request.Defaults, cancellationToken);
        if (defaultsProblem is not null) return Fail<MenuCategoryDto>(400, defaultsProblem);

        try
        {
            var created = await _repository.CreateCategoryAsync(
                tenantId,
                request with { Name = name, Description = NormalizeOptional(request.Description), Defaults = defaults },
                slug,
                cancellationToken);
            return Ok(201, created);
        }
        catch (MenuOrderPricesUnavailableException)
        {
            return Fail<MenuCategoryDto>(503, OrderPricesUpdateNeeded);
        }
    }

    public async Task<MenuResult<MenuCategoryDto>> UpdateCategoryAsync(
        Guid tenantId,
        Guid categoryId,
        UpsertMenuCategoryRequest request,
        CancellationToken cancellationToken = default)
    {
        var name = request.Name?.Trim() ?? string.Empty;
        if (string.IsNullOrWhiteSpace(name))
        {
            return Fail<MenuCategoryDto>(400, "Category name is required.");
        }

        if (await _repository.GetCategoryByIdAsync(tenantId, categoryId, cancellationToken) is not { } existing)
        {
            return Fail<MenuCategoryDto>(404, "Category not found.");
        }

        if (!existing.Name.Equals(name, StringComparison.OrdinalIgnoreCase) &&
            await CategoryNameExistsAsync(tenantId, name, categoryId, cancellationToken))
        {
            return Fail<MenuCategoryDto>(409, $"A category named '{name}' already exists.");
        }

        var slug = CategorySlug(request.Slug, name) ?? existing.Slug;

        if (await _repository.CategorySlugExistsAsync(tenantId, slug, categoryId, cancellationToken))
        {
            return Fail<MenuCategoryDto>(409, $"A category with slug '{slug}' already exists.");
        }

        var (defaultsProblem, defaults) = await CategoryDefaultsAsync(tenantId, request.Defaults, cancellationToken);
        if (defaultsProblem is not null) return Fail<MenuCategoryDto>(400, defaultsProblem);

        try
        {
            var updated = await _repository.UpdateCategoryAsync(
                tenantId,
                categoryId,
                request with { Name = name, Description = NormalizeOptional(request.Description), Defaults = defaults },
                slug,
                cancellationToken);
            return updated is null ? Fail<MenuCategoryDto>(404, "Category not found.") : Ok(200, updated);
        }
        catch (MenuOrderPricesUnavailableException)
        {
            return Fail<MenuCategoryDto>(503, OrderPricesUpdateNeeded);
        }
    }

    public async Task<MenuResult<IReadOnlyList<MenuCategoryDto>>> ReorderCategoriesAsync(
        Guid tenantId,
        ReorderMenuCategoriesRequest request,
        CancellationToken cancellationToken = default)
    {
        if (request.Items is null || request.Items.Count == 0)
        {
            return Fail<IReadOnlyList<MenuCategoryDto>>(400, "At least one category sort order is required.");
        }

        var seenIds = new HashSet<Guid>();
        foreach (var item in request.Items)
        {
            if (!seenIds.Add(item.CategoryId))
            {
                return Fail<IReadOnlyList<MenuCategoryDto>>(400, "Duplicate category IDs cannot be reordered together.");
            }
        }

        var existingCategories = await _repository.GetCategoriesAsync(tenantId, includeArchived: true, cancellationToken);
        var existingIds = existingCategories.Select(c => c.Id).ToHashSet();
        if (seenIds.Any(id => !existingIds.Contains(id)))
        {
            return Fail<IReadOnlyList<MenuCategoryDto>>(404, "One or more categories were not found.");
        }

        var updated = await _repository.ReorderCategoriesAsync(tenantId, request.Items, cancellationToken);
        return Ok(200, updated);
    }

    public async Task<MenuResult<MenuCategoryDto>> SetCategoryArchivedAsync(
        Guid tenantId,
        Guid categoryId,
        bool archived,
        CancellationToken cancellationToken = default)
    {
        if (await _repository.GetCategoryByIdAsync(tenantId, categoryId, cancellationToken) is null)
        {
            return Fail<MenuCategoryDto>(404, "Category not found.");
        }

        if (archived && await _repository.CategoryHasActiveItemsAsync(tenantId, categoryId, cancellationToken))
        {
            return Fail<MenuCategoryDto>(
                409,
                "Cannot archive a category that still has active menu items. Archive or move active items first.");
        }

        var updated = await _repository.SetCategoryArchivedAsync(tenantId, categoryId, archived, cancellationToken);
        return updated is null ? Fail<MenuCategoryDto>(404, "Category not found.") : Ok(200, updated);
    }

    public async Task<MenuResult<bool>> DeleteCategoryAsync(
        Guid tenantId,
        Guid categoryId,
        CancellationToken cancellationToken = default)
    {
        if (await _repository.GetCategoryByIdAsync(tenantId, categoryId, cancellationToken) is null)
        {
            return Fail<bool>(404, "Category not found.");
        }

        if (await _repository.CategoryHasItemsAsync(tenantId, categoryId, cancellationToken))
        {
            return Fail<bool>(409, "Cannot delete a category that still has menu items. Archive it or move items first.");
        }

        await _repository.DeleteCategoryAsync(tenantId, categoryId, cancellationToken);
        return Ok(204, true);
    }

    public async Task<IReadOnlyList<MenuItemDto>> GetMenuItemsAsync(
        Guid tenantId,
        Guid? categoryId = null,
        Guid? outletId = null,
        bool includeArchived = false,
        string? dietaryType = null,
        bool only86 = false,
        string? search = null,
        CancellationToken cancellationToken = default)
    {
        var normalizedDiet = string.IsNullOrWhiteSpace(dietaryType)
            ? null
            : MenuDietaryTypes.Normalize(dietaryType);
        var normalizedSearch = NormalizeOptional(search);

        var items = await _repository.GetMenuItemsAsync(
            tenantId,
            categoryId,
            outletId,
            includeArchived,
            normalizedDiet,
            only86,
            normalizedSearch,
            cancellationToken);

        var resolved = items
            .Select(item => ResolveEffectiveItem(item, outletId))
            .Where(item =>
            {
                if (normalizedDiet is not null && !string.Equals(item.DietaryType, normalizedDiet, StringComparison.OrdinalIgnoreCase))
                {
                    return false;
                }

                if (only86 && item.EffectiveAvailable)
                {
                    return false;
                }

                if (normalizedSearch is not null)
                {
                    var matchName = item.Name.Contains(normalizedSearch, StringComparison.OrdinalIgnoreCase);
                    var matchCode = item.ShortCode?.Contains(normalizedSearch, StringComparison.OrdinalIgnoreCase) ?? false;
                    if (!matchName && !matchCode)
                    {
                        return false;
                    }
                }

                return true;
            })
            .ToList();

        return resolved;
    }

    public async Task<MenuResult<MenuItemDto>> GetMenuItemByIdAsync(
        Guid tenantId,
        Guid itemId,
        CancellationToken cancellationToken = default)
    {
        var item = await _repository.GetMenuItemByIdAsync(tenantId, itemId, cancellationToken);
        return item is null ? Fail<MenuItemDto>(404, "Menu item not found.") : Ok(200, ResolveEffectiveItem(item, null));
    }

    public async Task<MenuResult<MenuItemDto>> CreateMenuItemAsync(
        Guid tenantId,
        UpsertMenuItemRequest request,
        CancellationToken cancellationToken = default)
    {
        var normalizedResult = await ValidateAndNormalizeItemAsync(tenantId, request, null, cancellationToken);
        if (!normalizedResult.Succeeded || normalizedResult.Data is null)
        {
            return Fail<MenuItemDto>(normalizedResult.StatusCode, normalizedResult.ErrorMessage!);
        }

        try { var created = await _repository.CreateMenuItemAsync(tenantId, normalizedResult.Data, cancellationToken);
        return Ok(201, created); }
        catch(Exception ex) when(SaveProblem(ex) is not null){return SaveProblem(ex)!;}
    }

    public async Task<MenuResult<MenuItemDto>> UpdateMenuItemAsync(
        Guid tenantId,
        Guid itemId,
        UpsertMenuItemRequest request,
        CancellationToken cancellationToken = default)
    {
        if (await _repository.GetMenuItemByIdAsync(tenantId, itemId, cancellationToken) is not { } existing)
        {
            return Fail<MenuItemDto>(404, "Menu item not found.");
        }

        var normalizedResult = await ValidateAndNormalizeItemAsync(tenantId, request, existing, cancellationToken);
        if (!normalizedResult.Succeeded || normalizedResult.Data is null)
        {
            return Fail<MenuItemDto>(normalizedResult.StatusCode, normalizedResult.ErrorMessage!);
        }

        try { var updated = await _repository.UpdateMenuItemAsync(tenantId, itemId, normalizedResult.Data, cancellationToken);
        return updated is null ? Fail<MenuItemDto>(404, "Menu item not found.") : Ok(200, updated); }
        catch(Exception ex) when(SaveProblem(ex) is not null){return SaveProblem(ex)!;}
    }

    private static MenuResult<MenuItemDto>? SaveProblem(Exception ex) => ex switch
    {
        CatalogIdentityException => Fail<MenuItemDto>(409, "Invalid or stale catalog identity; reload menu."),
        SharedAddonGroupMissingException => Fail<MenuItemDto>(409, "A shared add-on group on this dish was deleted. Reload the menu and try again."),
        UsedInComboException => Fail<MenuItemDto>(409, "A combo uses a size you removed. Take it out of the combo first."),
        OpenPriceUnavailableException => Fail<MenuItemDto>(503, "Open price needs a database update. Apply the open price script, then save again."),
        MenuExtrasUnavailableException => Fail<MenuItemDto>(503, MenuExtrasService.UpdateNeeded),
        MenuOrderPricesUnavailableException => Fail<MenuItemDto>(503, OrderPricesUpdateNeeded),
        _ => null
    };

    public async Task<MenuResult<MenuItemDto>> SetMenuItemArchivedAsync(
        Guid tenantId,
        Guid itemId,
        bool archived,
        CancellationToken cancellationToken = default)
    {
        if (!archived &&
            await _repository.GetMenuItemByIdAsync(tenantId, itemId, cancellationToken) is { } dish &&
            await _repository.GetCategoryByIdAsync(tenantId, dish.CategoryId, cancellationToken) is { ArchivedAt: not null } category)
        {
            return Fail<MenuItemDto>(409, ArchivedCategoryMessage(category.Name));
        }
        if (archived && await ComboProblemAsync(tenantId, itemId, cancellationToken) is { } problem)
        {
            return Fail<MenuItemDto>(409, problem);
        }

        var updated = await _repository.SetMenuItemArchivedAsync(tenantId, itemId, archived, cancellationToken);
        return updated is null ? Fail<MenuItemDto>(404, "Menu item not found.") : Ok(200, updated);
    }

    public async Task<MenuResult<bool>> DeleteMenuItemAsync(
        Guid tenantId,
        Guid itemId,
        CancellationToken cancellationToken = default)
    {
        if (await _repository.MenuItemHasDependenciesAsync(tenantId, itemId, cancellationToken))
        {
            return Fail<bool>(409, "Cannot delete a menu item that has pantry recipes or order history. Archive it instead.");
        }
        if (await ComboProblemAsync(tenantId, itemId, cancellationToken) is { } problem)
        {
            return Fail<bool>(409, problem);
        }

        var deleted = await _repository.DeleteMenuItemAsync(tenantId, itemId, cancellationToken);
        return deleted ? Ok(204, true) : Fail<bool>(404, "Menu item not found.");
    }

    public async Task<MenuResult<OutletMenuItemOverrideDto>> UpsertOutletMenuItemAsync(
        Guid tenantId,
        Guid outletId,
        Guid menuItemId,
        UpsertOutletMenuItemRequest request,
        Guid? actorUserId,
        CancellationToken cancellationToken = default)
    {
        if (request.PriceOverride is < 0)
        {
            return Fail<OutletMenuItemOverrideDto>(400, "Price override must be zero or positive.");
        }

        if (request.PriceOverride > MaxPrice)
        {
            return Fail<OutletMenuItemOverrideDto>(400, PriceTooLarge);
        }

        if (await _repository.GetOutletByIdAsync(tenantId, outletId, cancellationToken) is null)
        {
            return Fail<OutletMenuItemOverrideDto>(404, "Outlet not found.");
        }

        if (await _repository.GetMenuItemByIdAsync(tenantId, menuItemId, cancellationToken) is null)
        {
            return Fail<OutletMenuItemOverrideDto>(404, "Menu item not found.");
        }

        var saved = await _repository.UpsertOutletMenuItemAsync(
            tenantId,
            outletId,
            menuItemId,
            request with { Reason = NormalizeOptional(request.Reason) },
            actorUserId,
            cancellationToken);
        return Ok(200, saved);
    }

    public async Task<MenuResult<MenuItemDto>> ToggleAvailabilityAsync(
        Guid tenantId,
        Guid menuItemId,
        ToggleMenuAvailabilityRequest request,
        Guid? actorUserId,
        CancellationToken cancellationToken = default)
    {
        if (request.OutletId is Guid outletId &&
            await _repository.GetOutletByIdAsync(tenantId, outletId, cancellationToken) is null)
        {
            return Fail<MenuItemDto>(404, "Outlet not found.");
        }

        if (request.Until is not (null or "hour" or "tomorrow"))
        {
            return Fail<MenuItemDto>(400, "Choose when the dish comes back: in an hour, tomorrow, or when you restore it.");
        }
        if (request.Until is not null && (request.IsAvailable || request.VariantId is not null))
        {
            return Fail<MenuItemDto>(400, "Only a whole dish that is sold out can come back by itself.");
        }

        try
        {
            return await _repository.ToggleAvailabilityAsync(
                tenantId,
                menuItemId,
                request with { Reason = NormalizeOptional(request.Reason) },
                actorUserId,
                cancellationToken);
        }
        catch (MenuOrderPricesUnavailableException)
        {
            return Fail<MenuItemDto>(503, OrderPricesUpdateNeeded);
        }
    }

    public async Task<MenuResult<IReadOnlyList<MenuAvailabilityLogDto>>> GetAvailabilityLogsAsync(
        Guid tenantId,
        Guid menuItemId,
        CancellationToken cancellationToken = default)
    {
        if (await _repository.GetMenuItemByIdAsync(tenantId, menuItemId, cancellationToken) is null)
        {
            return Fail<IReadOnlyList<MenuAvailabilityLogDto>>(404, "Menu item not found.");
        }

        var logs = await _repository.GetAvailabilityLogsAsync(tenantId, menuItemId, cancellationToken);
        return Ok(200, logs);
    }

    private async Task<MenuResult<UpsertMenuItemRequest>> ValidateAndNormalizeItemAsync(
        Guid tenantId,
        UpsertMenuItemRequest request,
        MenuItemDto? existing,
        CancellationToken cancellationToken)
    {
        var normalized = NormalizeItem(request);
        if (!normalized.Succeeded)
        {
            return normalized;
        }

        var category = await _repository.GetCategoryByIdAsync(tenantId, request.CategoryId, cancellationToken);
        if (category is null)
        {
            return Fail<UpsertMenuItemRequest>(404, "Category not found.");
        }

        if (category.ArchivedAt is not null && existing?.CategoryId != category.Id)
        {
            return Fail<UpsertMenuItemRequest>(409, ArchivedCategoryMessage(category.Name));
        }

        if (request.StationId is Guid stationId &&
            await _repository.GetKitchenStationByIdAsync(tenantId, stationId, cancellationToken) is null)
        {
            return Fail<UpsertMenuItemRequest>(404, "Kitchen station not found.");
        }

        if ((normalized.Data!.OrderPrices ?? []).Concat(normalized.Data.Variants!.SelectMany(variant => variant.OrderPrices ?? [])).Any(price => price.OutletId is not null) &&
            !NamesOnlyOutlets(normalized.Data, (await _repository.GetOutletsAsync(tenantId, cancellationToken)).Select(outlet => outlet.Id).ToHashSet()))
        {
            return Fail<UpsertMenuItemRequest>(404, "Outlet not found.");
        }

        if (normalized.Data!.ShortCode is { } shortCode &&
            await _repository.ShortCodeExistsAsync(tenantId, shortCode, existing?.Id, cancellationToken))
        {
            return Fail<UpsertMenuItemRequest>(409, $"Short code '{shortCode}' is already in use.");
        }

        return await ComboContentsProblemAsync(tenantId, normalized.Data, existing, cancellationToken) is { } problem
            ? Fail<UpsertMenuItemRequest>(400, problem)
            : normalized;
    }

    private static MenuResult<UpsertMenuItemRequest> NormalizeItem(UpsertMenuItemRequest request)
    {
        var name = request.Name?.Trim() ?? string.Empty;
        if (string.IsNullOrWhiteSpace(name))
        {
            return Fail<UpsertMenuItemRequest>(400, "Item name is required.");
        }

        if (request.BasePrice < 0 || request.CostPrice < 0)
        {
            return Fail<UpsertMenuItemRequest>(400, "Base price and cost price must be non-negative.");
        }

        if (request.PrepTimeMinutes <= 0)
        {
            return Fail<UpsertMenuItemRequest>(400, "Preparation time must be greater than zero.");
        }

        var dietaryType = MenuDietaryTypes.Normalize(request.DietaryType);
        if (dietaryType is null)
        {
            return Fail<UpsertMenuItemRequest>(400, "Dietary type must be veg, non_veg, egg, or vegan.");
        }

        var taxCategory = string.IsNullOrWhiteSpace(request.TaxCategory) ? "food" : request.TaxCategory.Trim().ToLowerInvariant();

        var normalizedVariants = new List<UpsertMenuItemVariantRequest>();
        var variantNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var variant in request.Variants ?? [])
        {
            var vName = variant.Name?.Trim() ?? string.Empty;
            if (string.IsNullOrWhiteSpace(vName))
            {
                return Fail<UpsertMenuItemRequest>(400, "Variant name cannot be empty.");
            }
            if (variant.Price < 0 || variant.CostPrice < 0)
            {
                return Fail<UpsertMenuItemRequest>(400, $"Variant '{vName}' prices must be non-negative.");
            }
            if (!variantNames.Add(vName))
            {
                return Fail<UpsertMenuItemRequest>(400, $"Duplicate size name '{vName}'.");
            }
            normalizedVariants.Add(variant with { Name = vName, Sku = NormalizeOptional(variant.Sku) });
        }

        if (request.IsOpenPrice == true && normalizedVariants.Count > 0)
        {
            return Fail<UpsertMenuItemRequest>(400, "An open price dish cannot have sizes. Remove the sizes or turn off Open price.");
        }

        var normalizedGroups = new List<UpsertModifierGroupRequest>();
        foreach (var group in request.ModifierGroups ?? [])
        {
            if (group.SharedGroupId is not null)
            {
                normalizedGroups.Add(group with { Name = group.Name ?? string.Empty, Options = [], MinSelections = 0 });
                continue;
            }

            var gName = group.Name?.Trim() ?? string.Empty;
            if (string.IsNullOrWhiteSpace(gName))
            {
                return Fail<UpsertMenuItemRequest>(400, "Modifier group name cannot be empty.");
            }
            if (group.MinSelections < 0 || group.MaxSelections < 1 || group.MaxSelections < group.MinSelections)
            {
                return Fail<UpsertMenuItemRequest>(400, $"Modifier group '{gName}' selection bounds are invalid.");
            }

            var normalizedOptions = new List<UpsertModifierOptionRequest>();
            foreach (var opt in group.Options ?? [])
            {
                var oName = opt.Name?.Trim() ?? string.Empty;
                if (string.IsNullOrWhiteSpace(oName))
                {
                    return Fail<UpsertMenuItemRequest>(400, $"Modifier option name in '{gName}' cannot be empty.");
                }
                if (opt.Price < 0)
                {
                    return Fail<UpsertMenuItemRequest>(400, $"Modifier option '{oName}' price must be non-negative.");
                }
                var oDiet = MenuDietaryTypes.Normalize(opt.DietaryType);
                if (oDiet is null)
                {
                    return Fail<UpsertMenuItemRequest>(400, $"Invalid dietary type on modifier option '{oName}'.");
                }
                normalizedOptions.Add(opt with { Name = oName, DietaryType = oDiet });
            }

            normalizedGroups.Add(group with { Name = gName, Options = normalizedOptions });
        }

        var normalizedDish = request with
        {
            Name = name,
            ShortCode = NormalizeOptional(request.ShortCode),
            Description = NormalizeOptional(request.Description),
            ImageUrl = NormalizeOptional(request.ImageUrl),
            DietaryType = dietaryType,
            TaxCategory = taxCategory,
            Variants = normalizedVariants,
            ModifierGroups = normalizedGroups,
            HsnCode = NormalizeHsnCode(request.HsnCode)
        };
        var problem = NameProblem("Dish", name) ?? PriceProblem(normalizedDish) ?? AddOnProblem(normalizedDish)
            ?? HsnCodeProblem(normalizedDish.HsnCode) ?? PackingProblem(normalizedDish.PackingCharge) ?? ComboProblem(normalizedDish)
            ?? OrderPriceProblem(normalizedDish);
        return problem is null ? Ok(200, normalizedDish) : Fail<UpsertMenuItemRequest>(400, problem);
    }

    private static MenuItemDto ResolveEffectiveItem(MenuItemDto item, Guid? outletId)
    {
        if (outletId is null)
        {
            return item with
            {
                EffectivePrice = item.BasePrice,
                EffectiveAvailable = item.IsAvailable
            };
        }

        var ov = item.OutletOverrides.FirstOrDefault(o => o.OutletId == outletId.Value);
        var effectivePrice = ov?.PriceOverride ?? item.BasePrice;
        // Orders refuse a dish that is 86'd for all outlets, whatever the outlet's own setting says.
        var effectiveAvailable = item.IsAvailable && (ov is null || (ov.IsEnabled && ov.IsAvailable));

        return item with
        {
            EffectivePrice = effectivePrice,
            EffectiveAvailable = effectiveAvailable
        };
    }

    private static string? NormalizeOptional(string? value) =>
        string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    private static string ArchivedCategoryMessage(string name) =>
        $"Category '{name}' is archived. Restore it in Menu Settings first.";

    /// <summary>Null when neither has a Latin letter or digit, as with a name in Hindi.</summary>
    private static string? CategorySlug(string? requested, string name) =>
        new[] { requested ?? string.Empty, name }.Select(NormalizeSlug).FirstOrDefault(slug => slug.Length > 0);

    private async Task<bool> CategoryNameExistsAsync(Guid tenantId, string name, Guid? exceptId, CancellationToken cancellationToken) =>
        (await _repository.GetCategoriesAsync(tenantId, includeArchived: true, cancellationToken))
            .Any(category => category.Id != exceptId && category.Name.Trim().Equals(name, StringComparison.OrdinalIgnoreCase));

    private static string NormalizeSlug(string raw)
    {
        var lower = raw.Trim().ToLowerInvariant();
        var hyphenated = SlugReplaceRegex().Replace(lower, "-");
        return hyphenated.Trim('-');
    }

    private static MenuResult<T> Ok<T>(int statusCode, T data) => new(true, statusCode, Data: data);
    private static MenuResult<T> Fail<T>(int statusCode, string message) => new(false, statusCode, message);

    [GeneratedRegex("[^a-z0-9]+")]
    private static partial Regex SlugReplaceRegex();
}
