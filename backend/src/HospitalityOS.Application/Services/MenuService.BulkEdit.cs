using HospitalityOS.Application.DTOs.Menu;
using HospitalityOS.Domain.Constants;

namespace HospitalityOS.Application.Services;

public sealed partial class MenuService
{
    public async Task<MenuResult<BulkEditDishesResult>> BulkEditDishesAsync(
        Guid tenantId,
        BulkEditDishesRequest request,
        Guid? actorUserId,
        CancellationToken cancellationToken = default)
    {
        if (request.Dishes is not { Count: > 0 and <= MaxBulkDishes } ||
            request.Dishes.DistinctBy(dish => dish.Id).Count() != request.Dishes.Count)
        {
            return Fail<BulkEditDishesResult>(400, $"Choose between 1 and {MaxBulkDishes} different dishes.");
        }
        if (await BulkEditRequestProblemAsync(tenantId, request, cancellationToken) is { } refusal)
        {
            return refusal;
        }

        var menu = (await _repository.GetMenuItemsAsync(tenantId, cancellationToken: cancellationToken)).ToDictionary(dish => dish.Id);
        var prices = new List<BulkNewPrice>();
        var problems = new List<BulkEditProblem>();
        foreach (var chosen in request.Dishes)
        {
            // An archived dish is not on this list either.
            if (!menu.TryGetValue(chosen.Id, out var dish))
            {
                problems.Add(new BulkEditProblem(chosen.Id, "One of the dishes was archived or deleted."));
                continue;
            }
            if (dish.UpdatedAt != chosen.ExpectedUpdatedAt)
            {
                problems.Add(new BulkEditProblem(dish.Id, $"{dish.Name} was changed by someone else. Reload the menu and try again."));
                continue;
            }
            if (request is { IsAvailable: true, OutletId: not null } && !dish.IsAvailable)
            {
                problems.Add(new BulkEditProblem(dish.Id, $"{dish.Name} is sold out at every outlet. Restore it from All outlets."));
            }

            var newPrices = request.PriceChange is { } change ? NewPrices(dish, change) : [];
            prices.AddRange(newPrices);
            problems.AddRange(newPrices
                .Where(price => price.NewPrice <= 0 || price.NewPrice > MaxPrice)
                .Select(price => new BulkEditProblem(dish.Id, $"{price.Name} would cost {price.NewPrice:0.00}. Choose a different change.")));
        }

        if (problems.Count > 0 || request.CheckOnly)
        {
            return Ok(200, new BulkEditDishesResult(0, prices, problems));
        }

        var edit = request with
        {
            Reason = NormalizeOptional(request.Reason),
            HsnCode = NormalizeHsnCode(request.HsnCode),
            TaxCategory = NormalizeOptional(request.TaxCategory)?.ToLowerInvariant(),
            DietaryType = MenuDietaryTypes.Normalize(request.DietaryType)
        };
        try
        {
            return await _repository.TryEditDishesAsync(tenantId, edit, prices, actorUserId, cancellationToken)
                ? Ok(200, new BulkEditDishesResult(request.Dishes.Count, prices, []))
                : Fail<BulkEditDishesResult>(409, "The menu changed while you were editing, so nothing was saved. Reload the menu and try again.");
        }
        catch (MenuExtrasUnavailableException)
        {
            return Fail<BulkEditDishesResult>(503, MenuExtrasService.UpdateNeeded);
        }
        catch (MenuOrderPricesUnavailableException)
        {
            return Fail<BulkEditDishesResult>(503, OrderPricesUpdateNeeded);
        }
    }

    private async Task<MenuResult<BulkEditDishesResult>?> BulkEditRequestProblemAsync(
        Guid tenantId, BulkEditDishesRequest request, CancellationToken cancellationToken)
    {
        if (request is { CategoryId: null, StationId: null, PriceChange: null, IsAvailable: null, HsnCode: null, PackingCharge: null, TaxCategory: null, DietaryType: null })
        {
            return Fail<BulkEditDishesResult>(400, "Choose what to change.");
        }
        if (request.PriceChange is { } change)
        {
            if (change.Kind is not ("percent" or "amount") || change.Value == 0 || Math.Abs(change.Value) > MaxPrice ||
                change.RoundTo is < 0 or > 1000)
            {
                return Fail<BulkEditDishesResult>(400, "Enter how much to change prices by, such as 10 or -10.");
            }
            if (change.OrderType is not null && !OrderTypes.Contains(change.OrderType))
            {
                return Fail<BulkEditDishesResult>(400, "An order type must be takeaway or delivery.");
            }
        }
        if (request.TaxCategory is not null && string.IsNullOrWhiteSpace(request.TaxCategory))
        {
            return Fail<BulkEditDishesResult>(400, "Choose a tax category.");
        }
        if (request.DietaryType is not null && MenuDietaryTypes.Normalize(request.DietaryType) is null)
        {
            return Fail<BulkEditDishesResult>(400, "Dietary type must be veg, non_veg, egg, or vegan.");
        }
        if ((HsnCodeProblem(NormalizeHsnCode(request.HsnCode)) ?? PackingProblem(request.PackingCharge)) is { } problem)
        {
            return Fail<BulkEditDishesResult>(400, problem);
        }
        if (request.CategoryId is Guid categoryId)
        {
            var category = await _repository.GetCategoryByIdAsync(tenantId, categoryId, cancellationToken);
            if (category is null) return Fail<BulkEditDishesResult>(404, "Category not found.");
            if (category.ArchivedAt is not null) return Fail<BulkEditDishesResult>(409, ArchivedCategoryMessage(category.Name));
        }
        if (request.StationId is Guid stationId &&
            await _repository.GetKitchenStationByIdAsync(tenantId, stationId, cancellationToken) is null)
        {
            return Fail<BulkEditDishesResult>(404, "Kitchen station not found.");
        }
        if (request.OutletId is Guid outletId &&
            await _repository.GetOutletByIdAsync(tenantId, outletId, cancellationToken) is null)
        {
            return Fail<BulkEditDishesResult>(404, "Outlet not found.");
        }
        return null;
    }

    /// <summary>
    /// The base price and each variant's price after the change, leaving out those that stay the same.
    /// Free dishes stay free, and staff type the price of an open price dish.
    /// </summary>
    private static List<BulkNewPrice> NewPrices(MenuItemDto dish, BulkPriceChange change)
    {
        if (dish.IsOpenPrice) return [];

        // Guests pay a size's own price, so a takeaway or delivery price is only for what is sold.
        decimal Current(IReadOnlyList<OrderPriceDto>? prices, decimal usual) => change.OrderType is null
            ? usual
            : prices?.FirstOrDefault(price => price.OutletId is null && price.OrderType == change.OrderType)?.Price ?? usual;
        var current = dish.Variants
            .Select(variant => (Id: (Guid?)variant.Id, Name: $"{dish.Name} ({variant.Name})", Price: Current(variant.OrderPrices, variant.Price)));
        if (change.OrderType is null || dish.Variants.Count == 0)
        {
            current = current.Prepend((Id: null, dish.Name, Price: Current(dish.OrderPrices, dish.BasePrice)));
        }
        return current
            .Where(price => price.Price > 0)
            .Select(price => new BulkNewPrice(dish.Id, price.Id, price.Name, price.Price, NewPrice(price.Price, change)))
            .Where(price => price.NewPrice != price.OldPrice)
            .ToList();
    }

    private static decimal NewPrice(decimal price, BulkPriceChange change)
    {
        var changed = change.Kind == "percent" ? price + price * (change.Value / 100m) : price + change.Value;
        return change.RoundTo > 0
            ? Math.Round(changed / change.RoundTo, MidpointRounding.AwayFromZero) * change.RoundTo
            : Math.Round(changed, 2, MidpointRounding.AwayFromZero);
    }
}
