using HospitalityOS.Application.DTOs.Menu;

namespace HospitalityOS.Application.Services;

public sealed partial class MenuService
{
    private const int MaxBulkDishes = 1000;
    private const int MaxNameLength = 200;
    private const decimal MaxPrice = 99_999_999.99m;
    private const string PriceTooLarge = "A price is too large. The highest price is 99,999,999.99.";

    /// <summary>
    /// Checks every dish and reports all its problems at once, then saves the whole list or nothing. A dish with Dish.ExpectedUpdatedAt
    /// changes the one on the menu with its Id; the others are added.
    /// </summary>
    public async Task<MenuResult<BulkAddDishesResult>> BulkAddDishesAsync(
        Guid tenantId,
        BulkAddDishesRequest request,
        CancellationToken cancellationToken = default,
        Guid? actorUserId = null)
    {
        if (request.Dishes is not { Count: > 0 and <= MaxBulkDishes })
        {
            return Fail<BulkAddDishesResult>(400, $"Add between 1 and {MaxBulkDishes} dishes at a time.");
        }

        var (change, problems) = await PlanListAsync(tenantId, request.Dishes, cancellationToken);
        var newCategoryNames = change.Categories.Select(category => category.Name).ToArray();
        if (problems.Count > 0 || request.CheckOnly)
        {
            return Ok(200, new BulkAddDishesResult(0, newCategoryNames, problems));
        }

        return await SaveListAsync<BulkAddDishesResult>(tenantId, change, actorUserId,
            () => new BulkAddDishesResult(change.Dishes.Count, newCategoryNames, [],
                change.Dishes.Select(dish => dish.Id).ToArray(), change.Categories.Select(category => category.Id).ToArray()),
            "The menu changed while you were adding dishes, so nothing was saved. Check the list again.", cancellationToken);
    }

    public async Task<MenuResult<bool>> UndoBulkAsync(
        Guid tenantId, UndoBulkRequest request, Guid? actorUserId, CancellationToken cancellationToken = default)
    {
        const string TooLate = "This list can no longer be taken back, because one of its dishes was ordered or changed since.";
        var added = request.Added ?? [];
        var changed = request.Changed ?? [];
        if (added.Count + changed.Count is 0 or > MaxBulkDishes || added.DistinctBy(dish => dish.Id).Count() != added.Count)
        {
            return Fail<bool>(400, "There is nothing to take back.");
        }

        var change = new MenuListChange([], [], [], []);
        if (changed.Count > 0)
        {
            if (changed.Any(entry => entry.Id is null || entry.Dish.ExpectedUpdatedAt is null)) return Fail<bool>(400, "There is nothing to take back.");
            (change, var problems) = await PlanListAsync(tenantId, changed, cancellationToken);
            if (problems.Count > 0) return Fail<bool>(409, TooLate);
        }
        return await SaveListAsync(tenantId, change with { Remove = added, RemoveCategories = request.CategoryIds ?? [] },
            actorUserId, () => true, TooLate, cancellationToken);
    }

    private async Task<MenuResult<T>> SaveListAsync<T>(
        Guid tenantId, MenuListChange change, Guid? actorUserId, Func<T> saved, string menuChanged, CancellationToken cancellationToken)
    {
        try
        {
            return await _repository.TrySaveListAsync(tenantId, change, actorUserId, cancellationToken)
                ? Ok(200, saved())
                : Fail<T>(409, menuChanged);
        }
        catch (Exception ex) when (ex is CatalogIdentityException or UsedInComboException or SharedAddonGroupMissingException)
        {
            return Fail<T>(409, menuChanged);
        }
        catch (MenuExtrasUnavailableException)
        {
            return Fail<T>(503, MenuExtrasService.UpdateNeeded);
        }
        catch (MenuOrderPricesUnavailableException)
        {
            return Fail<T>(503, OrderPricesUpdateNeeded);
        }
    }

    private async Task<(MenuListChange Change, List<BulkAddProblem> Problems)> PlanListAsync(
        Guid tenantId, IReadOnlyList<BulkAddDish> entries, CancellationToken cancellationToken)
    {
        var menu = (await _repository.GetMenuItemsAsync(tenantId, cancellationToken: cancellationToken)).ToDictionary(dish => dish.Id);
        var stationIds = (await _repository.GetKitchenStationsAsync(tenantId, cancellationToken: cancellationToken))
            .Select(station => station.Id).ToHashSet();
        var outletIds = (await _repository.GetOutletsAsync(tenantId, cancellationToken)).Select(outlet => outlet.Id).ToHashSet();
        var saved = await _repository.GetCategoriesAsync(tenantId, includeArchived: true, cancellationToken);
        var withKitchen = saved.Where(category => category.Kitchens is { Count: > 0 }).Select(category => category.Id).ToHashSet();
        var categories = new BulkCategories(saved);

        // The dishes this list changes give up their names and codes first, so a list can swap two of them.
        var changing = entries.Where(entry => entry.Dish.ExpectedUpdatedAt is not null && entry.Id is not null).Select(entry => entry.Id!.Value).ToHashSet();
        var staying = menu.Values.Where(dish => !changing.Contains(dish.Id)).ToArray();
        var dishKeys = staying.Select(dish => DishKey(dish.CategoryId, dish.Name)).ToHashSet();
        var shortCodes = staying.Where(dish => dish.ShortCode is not null).Select(dish => dish.ShortCode!).ToHashSet(StringComparer.OrdinalIgnoreCase);

        var dishes = new List<MenuListDish>();
        var problems = new List<BulkAddProblem>();
        var planned = new Dictionary<Guid, (BulkAddDish Entry, UpsertMenuItemRequest Dish)>();
        foreach (var entry in entries)
        {
            void Report(string? problem)
            {
                if (problem is not null) problems.Add(new BulkAddProblem(entry.Row, problem));
            }

            var isNew = entry.Dish.ExpectedUpdatedAt is null;
            var id = entry.Id ?? Guid.NewGuid();
            if (!isNew && (entry.Id is null || !menu.TryGetValue(id, out _)))
            {
                Report("This dish was archived or deleted since you downloaded the menu.");
                continue;
            }
            if (!isNew && menu[id].UpdatedAt != entry.Dish.ExpectedUpdatedAt)
            {
                Report($"{menu[id].Name} was changed by someone else. Check the list again.");
            }
            if (planned.ContainsKey(id) || (isNew && menu.ContainsKey(id)))
            {
                Report("This dish is in the list twice.");
                continue;
            }

            var categoryName = entry.CategoryName?.Trim() ?? string.Empty;
            var normalized = NormalizeItem(entry.Dish);
            var dish = normalized.Data ?? entry.Dish;
            Report(NameProblem("Category", categoryName));
            Report(normalized.ErrorMessage);
            if (categoryName.Length > 0 && NameProblem("Category", categoryName) is null)
            {
                var (categoryId, categoryProblem) = categories.FindOrAdd(categoryName);
                dish = dish with { CategoryId = categoryId };
                Report(categoryProblem);
                Report(dish.StationId is null && withKitchen.Contains(categoryId) ? null : StationProblem(dish.StationId, stationIds));
                if (!string.IsNullOrWhiteSpace(dish.Name) && !dishKeys.Add(DishKey(categoryId, dish.Name)))
                {
                    Report($"'{dish.Name.Trim()}' is already in {categoryName}, on the menu or earlier in this list.");
                }
            }
            if (NormalizeOptional(dish.ShortCode) is { } shortCode && !shortCodes.Add(shortCode))
            {
                Report($"Short code '{shortCode}' is already in use, on the menu or earlier in this list.");
            }
            var outlets = entry.Outlets ?? [];
            Report(outlets.Any(outlet => !outletIds.Contains(outlet.OutletId)) || !NamesOnlyOutlets(dish, outletIds) ? "Outlet not found."
                : outlets.Any(outlet => outlet.PriceOverride is < 0) ? "An outlet's price must be zero or more."
                : outlets.Any(outlet => outlet.PriceOverride > MaxPrice) ? PriceTooLarge
                : null);

            dishes.Add(new MenuListDish(id, isNew, dish, outlets));
            planned[id] = (entry, dish);
        }

        if (dishes.Any(dish => dish.Dish.ComboItems is { Count: > 0 }))
        {
            var parts = staying.ToDictionary(dish => dish.Id, ComboPart.From);
            foreach (var (id, (_, dish)) in planned)
            {
                // A size added by this list has no id yet, so a combo cannot name it until the next one.
                parts[id] = new ComboPart(dish.Name, dish.IsOpenPrice ?? (menu.TryGetValue(id, out var before) && before.IsOpenPrice),
                    dish.ComboItems is { Count: > 0 }, (dish.Variants ?? []).Select(variant => variant.Id ?? Guid.Empty).ToArray());
            }
            foreach (var (id, (entry, dish)) in planned)
            {
                if (ComboPartsProblem(dish, id, parts) is { } problem) problems.Add(new BulkAddProblem(entry.Row, problem));
            }
        }
        return (new MenuListChange(categories.Added, dishes, [], []), problems);
    }

    private static string DishKey(Guid categoryId, string name) => $"{categoryId}/{name.Trim().ToLowerInvariant()}";

    private static string? NameProblem(string kind, string name) =>
        name.Length == 0 ? $"{kind} name is required."
        : name.Length > MaxNameLength ? $"{kind} name is longer than {MaxNameLength} characters."
        : null;

    private static string? PriceProblem(UpsertMenuItemRequest dish) =>
        dish.BasePrice > MaxPrice || dish.CostPrice > MaxPrice ||
        dish.Variants!.Any(variant => variant.Price > MaxPrice || variant.CostPrice > MaxPrice) ||
        dish.ModifierGroups!.SelectMany(group => group.Options!).Any(option => option.Price > MaxPrice)
            ? PriceTooLarge
            : null;

    private static string? AddOnProblem(UpsertMenuItemRequest dish) =>
        dish.ModifierGroups!.FirstOrDefault(group => group.MinSelections > group.Options!.Count) is { } group
            ? $"Add-on group '{group.Name}' asks for at least {group.MinSelections} choices but has only {group.Options!.Count}."
            : null;

    private static string? StationProblem(Guid? stationId, HashSet<Guid> stationIds) =>
        stationId is not Guid id
            ? stationIds.Count > 0 ? "Choose a kitchen station. Orders with this dish are refused without one." : null
            : stationIds.Contains(id) ? null : "Kitchen station not found.";

    /// <summary>Finds the category a row names, or plans a new one the first time a name appears.</summary>
    private sealed class BulkCategories(IReadOnlyList<MenuCategoryDto> existing)
    {
        private readonly List<NewMenuCategory> added = [];

        public IReadOnlyList<NewMenuCategory> Added => added;

        public (Guid Id, string? Problem) FindOrAdd(string name)
        {
            var slug = NormalizeSlug(name);
            // Two spellings with the same slug, such as "Main Course" and "main-course", are one category.
            bool Matches(string otherName, string otherSlug) =>
                otherName.Equals(name, StringComparison.OrdinalIgnoreCase) || (slug.Length > 0 && otherSlug == slug);

            if (existing.FirstOrDefault(category => Matches(category.Name, category.Slug)) is { } found)
            {
                return (found.Id, found.ArchivedAt is null
                    ? null
                    : ArchivedCategoryMessage(found.Name));
            }
            if (added.FirstOrDefault(category => Matches(category.Name, category.Slug)) is { } planned)
            {
                return (planned.Id, null);
            }

            var id = Guid.NewGuid();
            // A name without Latin letters or digits, such as one in Hindi, has no slug of its own.
            var sortOrder = existing.Select(category => category.SortOrder).DefaultIfEmpty(-1).Max() + 1 + added.Count;
            added.Add(new NewMenuCategory(id, name, slug.Length > 0 ? slug : $"category-{id:N}", sortOrder));
            return (id, null);
        }
    }
}
