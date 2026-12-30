using HospitalityOS.Application.DTOs.Menu;

namespace HospitalityOS.Application.Services;

/// <summary>Takeaway and delivery prices, and what a category sets for its dishes.</summary>
public sealed partial class MenuService
{
    public const string OrderPricesUpdateNeeded = "This needs a database update. Apply the menu order prices script, then try again.";

    private static readonly string[] OrderTypes = ["takeaway", "delivery"];

    private static string? OrderPriceProblem(UpsertMenuItemRequest dish)
    {
        if (dish.OrderPrices is { Count: > 0 })
        {
            if (dish.Variants!.Count > 0) return "This dish has sizes. Set the takeaway and delivery price of each size.";
            if (dish.IsOpenPrice == true) return "Staff type the price of an open price dish, so it has no takeaway or delivery price.";
        }
        return new[] { dish.OrderPrices }.Concat(dish.Variants!.Select(variant => variant.OrderPrices))
            .Select(OrderPriceListProblem).FirstOrDefault(problem => problem is not null);
    }

    private static string? OrderPriceListProblem(IReadOnlyList<OrderPriceDto>? prices)
    {
        if (prices is not { Count: > 0 }) return null;
        if (prices.Any(price => !OrderTypes.Contains(price.OrderType))) return "An order type must be takeaway or delivery.";
        if (prices.Any(price => price.Price < 0)) return "Takeaway and delivery prices must be zero or more.";
        if (prices.Any(price => price.Price > MaxPrice)) return PriceTooLarge;
        return prices.DistinctBy(price => (price.OutletId, price.OrderType)).Count() == prices.Count
            ? null
            : "A dish has two prices for the same outlet and order type. Keep one.";
    }

    private static bool NamesOnlyOutlets(UpsertMenuItemRequest dish, IReadOnlySet<Guid> outletIds) =>
        (dish.OrderPrices ?? []).Concat((dish.Variants ?? []).SelectMany(variant => variant.OrderPrices ?? []))
            .All(price => price.OutletId is not Guid outletId || outletIds.Contains(outletId));

    private async Task<(string? Problem, CategoryDefaultsRequest? Defaults)> CategoryDefaultsAsync(
        Guid tenantId, CategoryDefaultsRequest? defaults, CancellationToken cancellationToken)
    {
        if (defaults is null) return (null, null);
        if (defaults.PrepMinutes is <= 0 or > 1440) return ("Prep time must be between 1 and 1,440 minutes.", null);

        var kitchens = defaults.Kitchens ?? [];
        if (kitchens.DistinctBy(kitchen => kitchen.OutletId).Count() != kitchens.Count) return ("Choose one kitchen for each outlet.", null);
        if (kitchens.Count > 0)
        {
            var stations = (await _repository.GetKitchenStationsAsync(tenantId, cancellationToken: cancellationToken)).ToDictionary(station => station.Id);
            var outlets = (await _repository.GetOutletsAsync(tenantId, cancellationToken)).Select(outlet => outlet.Id).ToHashSet();
            if (kitchens.Any(kitchen => !outlets.Contains(kitchen.OutletId))) return ("Outlet not found.", null);
            if (kitchens.Any(kitchen => !stations.TryGetValue(kitchen.StationId, out var station)
                    || (station.OutletId is Guid at && at != kitchen.OutletId)))
            {
                return ("Choose a kitchen that is at that outlet.", null);
            }
        }
        return (null, defaults with { TaxCategory = NormalizeOptional(defaults.TaxCategory)?.ToLowerInvariant(), Kitchens = kitchens });
    }
}
