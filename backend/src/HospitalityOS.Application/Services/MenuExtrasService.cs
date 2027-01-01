using HospitalityOS.Application.Abstractions.Menu;
using HospitalityOS.Application.DTOs.Menu;
using HospitalityOS.Domain.Constants;

namespace HospitalityOS.Application.Services;

public sealed class MenuExtrasService(IMenuExtrasRepository extras, IMenuRepository menu) : IMenuExtrasService
{
    public const string UpdateNeeded = "This needs a database update. Apply the menu extras script, then try again.";

    private const int MaxOptions = 100;
    private const int MaxDishes = 5000;
    private const decimal MaxPrice = 99_999_999.99m;
    private const string TooExpensive = "A price is too large. The highest price is 99,999,999.99.";

    public Task<MenuResult<IReadOnlyList<SharedAddonGroupDto>>> GetSharedAddonGroupsAsync(Guid tenantId, CancellationToken cancellationToken = default) =>
        TryAsync(async () => Ok(200, await extras.GetSharedAddonGroupsAsync(tenantId, cancellationToken)));

    public Task<MenuResult<SharedAddonGroupDto>> SaveSharedAddonGroupAsync(
        Guid tenantId, Guid? id, SaveSharedAddonGroupRequest request, CancellationToken cancellationToken = default) => TryAsync(async () =>
    {
        var name = request.Name?.Trim() ?? string.Empty;
        var options = (request.Options ?? []).Select((option, index) => option with
        {
            Name = option.Name?.Trim() ?? string.Empty,
            DietaryType = MenuDietaryTypes.Normalize(option.DietaryType) ?? string.Empty,
            SortOrder = index
        }).ToArray();
        if (GroupProblem(name, request.MinSelections, request.MaxSelections, options) is { } problem)
        {
            return Fail<SharedAddonGroupDto>(400, problem);
        }

        var groups = await extras.GetSharedAddonGroupsAsync(tenantId, cancellationToken);
        if (groups.Any(group => group.Id != id && group.Name.Equals(name, StringComparison.OrdinalIgnoreCase)))
        {
            return Fail<SharedAddonGroupDto>(409, $"A shared add-on group named '{name}' already exists.");
        }
        if (await DishProblemAsync(tenantId, request.DishIds, cancellationToken) is { } dishProblem)
        {
            return Fail<SharedAddonGroupDto>(400, dishProblem);
        }

        var saved = await extras.SaveSharedAddonGroupAsync(
            tenantId, id, request with { Name = name, Options = options, DishIds = request.DishIds?.Distinct().ToArray() }, cancellationToken);
        return saved is null ? Fail<SharedAddonGroupDto>(404, "Shared add-on group not found.") : Ok(id is null ? 201 : 200, saved);
    });

    public Task<MenuResult<bool>> DeleteSharedAddonGroupAsync(Guid tenantId, Guid id, CancellationToken cancellationToken = default) =>
        TryAsync(async () => await extras.DeleteSharedAddonGroupAsync(tenantId, id, cancellationToken)
            ? Ok(204, true)
            : Fail<bool>(404, "Shared add-on group not found."));

    public Task<MenuResult<IReadOnlyList<TimedMenuDto>>> GetTimedMenusAsync(Guid tenantId, CancellationToken cancellationToken = default) =>
        TryAsync(async () => Ok(200, await extras.GetTimedMenusAsync(tenantId, cancellationToken)));

    public Task<MenuResult<TimedMenuDto>> SaveTimedMenuAsync(
        Guid tenantId, Guid? id, SaveTimedMenuRequest request, CancellationToken cancellationToken = default) => TryAsync(async () =>
    {
        var name = request.Name?.Trim() ?? string.Empty;
        var days = (request.Days ?? []).Distinct().Order().ToArray();
        var problem = name.Length is < 1 or > 80 ? "Enter a name of up to 80 characters, such as Breakfast."
            : days.Length == 0 || days.Any(day => day is < 0 or > 6) ? "Choose at least one day."
            : request.StartsAt == request.EndsAt ? "The start and end time are the same. Choose when this menu ends."
            : request.DishIds is not { Count: > 0 } ? "Choose at least one dish."
            : await DishProblemAsync(tenantId, request.DishIds, cancellationToken);
        if (problem is not null)
        {
            return Fail<TimedMenuDto>(400, problem);
        }
        if ((await extras.GetTimedMenusAsync(tenantId, cancellationToken))
            .Any(menu => menu.Id != id && menu.Name.Equals(name, StringComparison.OrdinalIgnoreCase)))
        {
            return Fail<TimedMenuDto>(409, $"A timed menu named '{name}' already exists.");
        }
        if (!await extras.TimeZoneWorksAsync(tenantId, cancellationToken))
        {
            return Fail<TimedMenuDto>(409, "The restaurant's time zone is not recognised. Correct it in Settings first.");
        }

        var saved = await extras.SaveTimedMenuAsync(
            tenantId, id, request with { Name = name, Days = days, DishIds = request.DishIds!.Distinct().ToArray() }, cancellationToken);
        return saved is null ? Fail<TimedMenuDto>(404, "Timed menu not found.") : Ok(id is null ? 201 : 200, saved);
    });

    public Task<MenuResult<bool>> DeleteTimedMenuAsync(Guid tenantId, Guid id, CancellationToken cancellationToken = default) =>
        TryAsync(async () => await extras.DeleteTimedMenuAsync(tenantId, id, cancellationToken)
            ? Ok(204, true)
            : Fail<bool>(404, "Timed menu not found."));

    public Task<MenuResult<IReadOnlyList<AreaPricesDto>>> GetAreaPricesAsync(Guid tenantId, CancellationToken cancellationToken = default) =>
        TryAsync(async () => Ok(200, await extras.GetAreaPricesAsync(tenantId, cancellationToken)));

    public Task<MenuResult<AreaPricesDto>> SaveAreaPricesAsync(
        Guid tenantId, Guid areaId, SaveAreaPricesRequest request, CancellationToken cancellationToken = default) => TryAsync(async () =>
    {
        var prices = request.Prices ?? [];
        if (prices.DistinctBy(price => (price.MenuItemId, price.VariantId)).Count() != prices.Count)
        {
            return Fail<AreaPricesDto>(400, "A dish has two prices for this area. Keep one.");
        }

        var dishes = (await menu.GetMenuItemsAsync(tenantId, includeArchived: true, cancellationToken: cancellationToken)).ToDictionary(dish => dish.Id);
        if (prices.Select(AreaPriceProblem).FirstOrDefault(problem => problem is not null) is { } found)
        {
            return Fail<AreaPricesDto>(400, found);
        }

        var saved = await extras.SaveAreaPricesAsync(tenantId, areaId, prices, cancellationToken);
        return saved is null ? Fail<AreaPricesDto>(404, "This dining area was deleted. Reload the page.") : Ok(200, saved);

        string? AreaPriceProblem(AreaPriceDto price)
        {
            if (!dishes.TryGetValue(price.MenuItemId, out var dish)) return "A dish on this list was deleted. Reload the page.";
            if (price.Price < 0) return $"The price of {dish.Name} must be zero or more.";
            if (price.Price > MaxPrice) return TooExpensive;
            if (dish.IsOpenPrice) return $"{dish.Name} is an open price dish. Staff type its price on each order.";
            return price.VariantId is null
                ? dish.Variants.Count > 0 ? $"{dish.Name} has variants. Enter a price for each variant." : null
                : dish.Variants.Any(variant => variant.Id == price.VariantId) ? null : $"A variant of {dish.Name} was deleted. Reload the page.";
        }
    });

    private static string? GroupProblem(string name, int min, int max, IReadOnlyList<UpsertModifierOptionRequest> options)
    {
        if (name.Length is < 1 or > 200) return "Enter a group name of up to 200 characters, such as Extra toppings.";
        if (options.Count is < 1 or > MaxOptions) return $"Add between 1 and {MaxOptions} add-ons to the group.";
        if (min < 0 || max < 1 || max < min) return "The most a customer can choose must be at least 1, and not below the least.";
        if (min > options.Count) return $"The group asks for at least {min} choices but has only {options.Count}.";
        if (options.Any(option => option.Name.Length == 0)) return "Enter a name for every add-on.";
        if (options.Any(option => option.DietaryType.Length == 0)) return "Dietary type must be veg, non_veg, egg, or vegan.";
        if (options.Any(option => option.Price < 0)) return "An add-on's price must be zero or more.";
        if (options.Any(option => option.Price > MaxPrice)) return TooExpensive;
        return options.DistinctBy(option => option.Name.ToLowerInvariant()).Count() == options.Count
            ? null
            : "Two add-ons in the group have the same name.";
    }

    private async Task<string?> DishProblemAsync(Guid tenantId, IReadOnlyList<Guid>? dishIds, CancellationToken cancellationToken)
    {
        if (dishIds is not { Count: > 0 }) return null;
        if (dishIds.Count > MaxDishes) return $"Choose up to {MaxDishes} dishes.";
        var known = (await menu.GetMenuItemsAsync(tenantId, includeArchived: true, cancellationToken: cancellationToken)).Select(dish => dish.Id).ToHashSet();
        return dishIds.All(known.Contains) ? null : "A chosen dish was deleted. Reload the page.";
    }

    private static async Task<MenuResult<T>> TryAsync<T>(Func<Task<MenuResult<T>>> work)
    {
        try
        {
            return await work();
        }
        catch (MenuExtrasUnavailableException)
        {
            return Fail<T>(503, UpdateNeeded);
        }
    }

    private static MenuResult<T> Ok<T>(int statusCode, T data) => new(true, statusCode, Data: data);
    private static MenuResult<T> Fail<T>(int statusCode, string message) => new(false, statusCode, message);
}
