using HospitalityOS.Application.DTOs.Menu;

namespace HospitalityOS.Application.Services;

public sealed partial class MenuService
{
    private const int MaxBulkDishes = 1000;
    private const int MaxNameLength = 200;
    private const decimal MaxPrice = 99_999_999.99m;
    private const string PriceTooLarge = "A price is too large. The highest price is 99,999,999.99.";

    public async Task<MenuResult<BulkAddDishesResult>> BulkAddDishesAsync(
        Guid tenantId,
        BulkAddDishesRequest request,
        CancellationToken cancellationToken = default)
    {
        if (request.Dishes is not { Count: > 0 and <= MaxBulkDishes })
        {
            return Fail<BulkAddDishesResult>(400, $"Add between 1 and {MaxBulkDishes} dishes at a time.");
        }

        var menu = await _repository.GetMenuItemsAsync(tenantId, cancellationToken: cancellationToken);
        var stationIds = (await _repository.GetKitchenStationsAsync(tenantId, cancellationToken: cancellationToken))
            .Select(station => station.Id).ToHashSet();
        var categories = new BulkCategories(await _repository.GetCategoriesAsync(tenantId, includeArchived: true, cancellationToken));
        var dishKeys = menu.Select(dish => DishKey(dish.CategoryId, dish.Name)).ToHashSet();
        var shortCodes = menu.Where(dish => dish.ShortCode is not null).Select(dish => dish.ShortCode!)
            .ToHashSet(StringComparer.OrdinalIgnoreCase);

        var dishes = new List<UpsertMenuItemRequest>();
        var problems = new List<BulkAddProblem>();
        foreach (var entry in request.Dishes)
        {
            var categoryName = entry.CategoryName?.Trim() ?? string.Empty;
            var problem = NameProblem("Category", categoryName);
            var normalized = NormalizeItem(entry.Dish);
            problem ??= normalized.ErrorMessage;
            if (problem is null)
            {
                var dish = normalized.Data!;
                var (categoryId, categoryProblem) = categories.FindOrAdd(categoryName);
                dish = dish with { CategoryId = categoryId };
                problem = categoryProblem
                    ?? StationProblem(dish.StationId, stationIds);
                if (problem is null && !dishKeys.Add(DishKey(categoryId, dish.Name)))
                {
                    problem = $"'{dish.Name}' is already in {categoryName}, on the menu or earlier in this list.";
                }
                if (problem is null && dish.ShortCode is not null && !shortCodes.Add(dish.ShortCode))
                {
                    problem = $"Short code '{dish.ShortCode}' is already in use, on the menu or earlier in this list.";
                }
                dishes.Add(dish);
            }
            if (problem is not null)
            {
                problems.Add(new BulkAddProblem(entry.Row, problem));
            }
        }

        var newCategories = categories.Added;
        var newCategoryNames = newCategories.Select(category => category.Name).ToArray();
        if (problems.Count > 0 || request.CheckOnly)
        {
            return Ok(200, new BulkAddDishesResult(0, newCategoryNames, problems));
        }

        try
        {
            return await _repository.TryAddDishesAsync(tenantId, newCategories, dishes, cancellationToken)
                ? Ok(200, new BulkAddDishesResult(dishes.Count, newCategoryNames, []))
                : Fail<BulkAddDishesResult>(409, "The menu changed while you were adding dishes, so nothing was saved. Check the list again.");
        }
        catch (MenuExtrasUnavailableException)
        {
            return Fail<BulkAddDishesResult>(503, MenuExtrasService.UpdateNeeded);
        }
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
