using System.Text.RegularExpressions;
using HospitalityOS.Application.DTOs.Menu;

namespace HospitalityOS.Application.Services;

public sealed partial class MenuService
{
    private const int MaxComboItems = 20;

    /// <summary>Null stays null, which leaves the saved code as it is. An empty code clears it.</summary>
    private static string? NormalizeHsnCode(string? code) => code?.Replace(" ", string.Empty);

    private static string? HsnCodeProblem(string? code) =>
        string.IsNullOrEmpty(code) || HsnCodeRegex().IsMatch(code) ? null : "An HSN code has 4, 6 or 8 digits, such as 996331.";

    private static string? PackingProblem(decimal? charge) =>
        charge is < 0 ? "Packing charge must be zero or more." : charge > MaxPrice ? PriceTooLarge : null;

    private static string? ComboProblem(UpsertMenuItemRequest dish)
    {
        if (dish.ComboItems is not { Count: > 0 } contents) return null;
        if (contents.Count > MaxComboItems) return $"A combo can hold up to {MaxComboItems} different dishes.";
        if (dish.Variants!.Count > 0) return "A combo cannot have sizes. Make one combo for each size.";
        if (dish.IsOpenPrice == true) return "A combo cannot be an open price dish. Set its price.";
        if (contents.Any(item => item.Quantity is < 1 or > 20)) return "Each dish in a combo needs a quantity from 1 to 20.";
        return contents.DistinctBy(item => (item.MenuItemId, item.VariantId)).Count() == contents.Count
            ? null
            : "A dish is in the combo twice. Raise its quantity instead.";
    }

    /// <summary>Checks the combo's dishes against the menu, and that a dish inside a combo stays one that a combo can hold.</summary>
    private async Task<string?> ComboContentsProblemAsync(
        Guid tenantId, UpsertMenuItemRequest dish, MenuItemDto? existing, CancellationToken cancellationToken)
    {
        var isCombo = dish.ComboItems is { Count: > 0 };
        if (existing is not null && (isCombo || dish.IsOpenPrice == true) &&
            await _repository.GetCombosWithDishAsync(tenantId, existing.Id, cancellationToken) is [var combo, ..])
        {
            return $"The combo '{combo}' uses this dish, so it cannot be {(isCombo ? "a combo itself" : "an open price dish")}.";
        }
        if (!isCombo) return null;

        var menu = (await _repository.GetMenuItemsAsync(tenantId, cancellationToken: cancellationToken)).ToDictionary(item => item.Id, ComboPart.From);
        return ComboPartsProblem(dish, existing?.Id, menu);
    }

    /// <summary>What a combo needs to know of a dish it holds. VariantIds are empty for a dish sold in one size.</summary>
    private sealed record ComboPart(string Name, bool IsOpenPrice, bool IsCombo, IReadOnlyList<Guid> VariantIds)
    {
        public static ComboPart From(MenuItemDto dish) =>
            new(dish.Name, dish.IsOpenPrice, dish.ComboItems is { Count: > 0 }, dish.Variants.Select(variant => variant.Id).ToArray());
    }

    private static string? ComboPartsProblem(UpsertMenuItemRequest dish, Guid? ownId, IReadOnlyDictionary<Guid, ComboPart> menu)
    {
        return (dish.ComboItems ?? []).Select(ItemProblem).FirstOrDefault(problem => problem is not null);

        string? ItemProblem(ComboItemRequest item)
        {
            if (item.MenuItemId == ownId) return "A combo cannot hold itself.";
            if (!menu.TryGetValue(item.MenuItemId, out var part)) return "A dish in the combo was archived or deleted. Take it out of the combo.";
            if (part.IsOpenPrice) return $"{part.Name} is an open price dish, so it cannot go in a combo.";
            if (part.IsCombo) return $"{part.Name} is a combo, so it cannot go in another combo.";
            if (item.VariantId is not Guid variantId) return part.VariantIds.Count > 0 ? $"Choose a size of {part.Name} for the combo." : null;
            return part.VariantIds.Contains(variantId) ? null : $"The chosen size of {part.Name} no longer exists. Choose another.";
        }
    }

    private async Task<string?> ComboProblemAsync(Guid tenantId, Guid itemId, CancellationToken cancellationToken) =>
        await _repository.GetCombosWithDishAsync(tenantId, itemId, cancellationToken) is [var combo, ..]
            ? $"The combo '{combo}' uses this dish. Take it out of the combo first."
            : null;

    [GeneratedRegex("^(?:[0-9]{4}|[0-9]{6}|[0-9]{8})$")]
    private static partial Regex HsnCodeRegex();
}
