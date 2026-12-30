using System.Security.Cryptography;
using System.Text;

namespace HospitalityOS.Application.Abstractions.Tenancy;

public sealed record GuestMenuOption(Guid Id, string Name, decimal Price, string DietaryType);
public sealed record GuestMenuGroup(Guid Id, string Name, int MinSelections, int MaxSelections, IReadOnlyList<GuestMenuOption> Options);
public sealed record GuestMenuVariant(Guid Id, string Name, decimal Price);
public sealed record GuestMenuItem(Guid Id, string Name, string? Description, string DietaryType, bool IsBestseller, decimal Price,
    IReadOnlyList<GuestMenuVariant> Variants, IReadOnlyList<GuestMenuGroup> Groups, string? ImageUrl = null);
public sealed record GuestMenuCategory(Guid Id, string Name, IReadOnlyList<GuestMenuItem> Items);

/// <summary>What a guest sees after scanning a table code. It holds only what is safe to show anyone: no costs, stations or stock.</summary>
/// <param name="OrderingNote">Why this table cannot order right now, or null when it can.</param>
public sealed record GuestMenu(string RestaurantName, string OutletName, string TableLabel, string Currency, string? OrderingNote,
    IReadOnlyList<GuestMenuCategory> Categories);

public sealed record GuestOrderLine(Guid MenuItemId, Guid? VariantId, IReadOnlyList<Guid> ModifierOptionIds, int Quantity, string? Notes);

/// <summary>An order sent from a guest's phone. The id is chosen by the phone, so sending it again after a lost reply is safe.</summary>
public sealed record GuestOrderSubmission(Guid RequestId, IReadOnlyList<GuestOrderLine> Lines, decimal ExpectedSubtotal);

/// <summary>A line with the names and price the guest saw. UnitPrice includes add-ons.</summary>
public sealed record PricedGuestOrderLine(GuestOrderLine Line, string ItemName, string? VariantName, IReadOnlyList<string> OptionNames, decimal UnitPrice);

public sealed record GuestOrderLineView(string ItemName, string? VariantName, IReadOnlyList<string> OptionNames, int Quantity, string? Notes, decimal UnitPrice);
public sealed record GuestOrderView(Guid Id, string Status, decimal Subtotal, DateTimeOffset CreatedAt, string? DeclineReason, IReadOnlyList<GuestOrderLineView> Lines);

public sealed record GuestOrderResult(int StatusCode, GuestOrderView? Order = null, string? Error = null);

public interface IGuestOrderRepository
{
    /// <summary>Returns null when the code is unknown, replaced, or QR ordering is off at the outlet.</summary>
    Task<GuestMenu?> MenuAsync(string token, CancellationToken ct);

    /// <summary>Saves the order for staff to accept. Nothing reaches the kitchen from here.</summary>
    Task<GuestOrderResult> PlaceAsync(string token, string guestKey, GuestOrderSubmission submission, CancellationToken ct);

    /// <summary>Recent orders sent from this phone at this table, newest first. Works after the code is replaced, so a guest can still follow an order.</summary>
    Task<IReadOnlyList<GuestOrderView>> OrdersAsync(string token, string guestKey, CancellationToken ct);
}

/// <summary>The secret a guest's phone makes for itself. Only its hash is stored.</summary>
public static class GuestKey
{
    public static bool Valid(string? key) => key is { Length: 64 } && key.All(char.IsAsciiHexDigitLower);
    public static string Hash(string key) => Convert.ToHexString(SHA256.HashData(Encoding.ASCII.GetBytes(key))).ToLowerInvariant();
}

public static class GuestOrderRules
{
    public const int MaxLines = 20;
    public const int MaxQuantity = 20;
    public const int MaxNotesLength = 200;
    public const int MaxOptionsPerLine = 30;
    public const int MaxWaitingPerTable = 3;
    public static readonly TimeSpan WaitingTime = TimeSpan.FromMinutes(30);
    public const string MenuChanged = "The menu or a price has changed. Check your order and send it again.";

    /// <summary>Returns why the order is malformed, or null when it can be checked against the menu.</summary>
    public static string? Problem(GuestOrderSubmission submission)
    {
        if (submission.RequestId == Guid.Empty) return "The order could not be read. Refresh the page and try again.";
        if (submission.Lines.Count is 0 or > MaxLines) return $"Choose between 1 and {MaxLines} dishes for each order.";
        foreach (var line in submission.Lines)
        {
            if (line.Quantity is < 1 or > MaxQuantity) return $"Choose a quantity from 1 to {MaxQuantity} for each dish.";
            if (line.Notes is { } notes && (notes.Length > MaxNotesLength || notes.Any(char.IsControl)))
                return $"Keep each note on one line, up to {MaxNotesLength} characters.";
            if (line.ModifierOptionIds.Count > MaxOptionsPerLine || !OrderModifierRules.ValidIds(line.ModifierOptionIds))
                return "The add-on choices could not be read. Choose them again.";
        }
        return null;
    }

    /// <summary>
    /// Prices the order from the menu the guest can see now. Returns null when any dish, size or add-on is no longer offered that way,
    /// so a guest can never order something the menu page would not show.
    /// </summary>
    public static IReadOnlyList<PricedGuestOrderLine>? Price(GuestMenu menu, IReadOnlyList<GuestOrderLine> lines)
    {
        var items = menu.Categories.SelectMany(category => category.Items).ToDictionary(item => item.Id);
        var priced = new List<PricedGuestOrderLine>();
        foreach (var line in lines)
        {
            if (!items.TryGetValue(line.MenuItemId, out var item)) return null;
            var variant = item.Variants.FirstOrDefault(row => row.Id == line.VariantId);
            if (variant is null && (line.VariantId is not null || item.Variants.Count > 0)) return null;

            var chosen = new List<GuestMenuOption>();
            foreach (var group in item.Groups)
            {
                var picked = group.Options.Where(option => line.ModifierOptionIds.Contains(option.Id)).ToArray();
                if (picked.Length < group.MinSelections || picked.Length > group.MaxSelections) return null;
                chosen.AddRange(picked);
            }
            if (chosen.Count != line.ModifierOptionIds.Count) return null;

            priced.Add(new(line, item.Name, variant?.Name, chosen.Select(option => option.Name).ToArray(),
                (variant?.Price ?? item.Price) + chosen.Sum(option => option.Price)));
        }
        return priced;
    }

    public static decimal Subtotal(IEnumerable<PricedGuestOrderLine> lines) => lines.Sum(line => line.UnitPrice * line.Line.Quantity);
}
