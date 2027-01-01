using HospitalityOS.Domain.Constants;

namespace HospitalityOS.Application.Inventory;

public sealed record OrderBomOrderLine(Guid MenuItemId, Guid? VariantId, int Quantity);

public sealed record OrderBomRecipeLine(
    Guid MenuItemId,
    Guid? VariantId,
    Guid InventoryItemId,
    decimal QuantityRequired,
    string RecipeUnit,
    string IngredientBaseUnit);

public sealed record OrderBomIngredientRequirement(
    Guid InventoryItemId,
    decimal RequiredBaseQuantity,
    string BaseUnit);

public sealed record OrderBomDeductionPlan(
    decimal DeductQuantity,
    decimal NewBalance,
    decimal ShortfallQuantity);

public static class OrderBomConsumptionCalculator
{
    public static IReadOnlyList<OrderBomIngredientRequirement> ComputeRequirements(
        IReadOnlyList<OrderBomOrderLine> orderLines,
        IReadOnlyList<OrderBomRecipeLine> recipes)
    {
        ArgumentNullException.ThrowIfNull(orderLines);
        ArgumentNullException.ThrowIfNull(recipes);

        if (orderLines.Count == 0 || recipes.Count == 0)
            return Array.Empty<OrderBomIngredientRequirement>();

        var variantRecipeKeys = recipes
            .Where(r => r.VariantId.HasValue)
            .Select(r => (r.MenuItemId, VariantId: r.VariantId!.Value))
            .ToHashSet();

        var totals = new Dictionary<Guid, decimal>();
        var baseUnits = new Dictionary<Guid, string>();

        foreach (var item in orderLines)
        {
            if (item.Quantity <= 0) continue;

            var useVariantSpecific = item.VariantId.HasValue &&
                                     variantRecipeKeys.Contains((item.MenuItemId, item.VariantId.Value));

            var matched = useVariantSpecific
                ? recipes.Where(r => r.MenuItemId == item.MenuItemId && r.VariantId == item.VariantId)
                : recipes.Where(r => r.MenuItemId == item.MenuItemId && r.VariantId is null);

            foreach (var recipe in matched)
            {
                if (recipe.QuantityRequired <= 0) continue;
                var perDishBase = InventoryUnits.ConvertQuantity(
                    recipe.QuantityRequired,
                    recipe.RecipeUnit,
                    recipe.IngredientBaseUnit);
                if (perDishBase is null || perDishBase.Value <= 0) continue;

                var totalForOrderLine = perDishBase.Value * item.Quantity;
                totals[recipe.InventoryItemId] = totals.GetValueOrDefault(recipe.InventoryItemId) + totalForOrderLine;
                baseUnits[recipe.InventoryItemId] = recipe.IngredientBaseUnit;
            }
        }

        return totals
            .Where(kv => kv.Value > 0)
            .Select(kv => new OrderBomIngredientRequirement(
                kv.Key,
                Math.Round(kv.Value, 3, MidpointRounding.AwayFromZero),
                baseUnits[kv.Key]))
            .Where(req => req.RequiredBaseQuantity > 0)
            .OrderBy(req => req.InventoryItemId)
            .ToArray();
    }

    public static OrderBomDeductionPlan ComputeClampedDeduction(decimal currentBalance, decimal requiredBaseQuantity)
    {
        var available = Math.Max(0m, Math.Round(currentBalance, 3, MidpointRounding.AwayFromZero));
        var required = Math.Max(0m, Math.Round(requiredBaseQuantity, 3, MidpointRounding.AwayFromZero));
        var deduct = Math.Round(Math.Min(available, required), 3, MidpointRounding.AwayFromZero);
        var newBalance = Math.Round(available - deduct, 3, MidpointRounding.AwayFromZero);
        var shortfall = Math.Round(Math.Max(0m, required - deduct), 3, MidpointRounding.AwayFromZero);
        return new OrderBomDeductionPlan(deduct, newBalance, shortfall);
    }
}
