namespace HospitalityOS.Application.Billing;

/// <summary>A dish still on the order screen. A null menu item is an open item typed by staff.</summary>
public sealed record BillQuoteLine(Guid? MenuItemId, long UnitMinor, int Quantity);

/// <summary>What the order screen wants a total for: the running order, if there is one, and the dishes not sent yet.</summary>
public sealed record BillQuoteRequest(Guid? SessionId, IReadOnlyList<BillQuoteLine> Lines);

/// <summary>The total with tax before any discount. It is only shown: the bill works out its own total.</summary>
public sealed record BillQuote(long SubtotalMinor, long TaxMinor, long RoundingMinor, long TotalMinor);

public interface ISessionBillQuotes
{
    /// <summary>Saves nothing.</summary>
    Task<BillingResult<BillQuote>> QuoteAsync(BillingScope scope, BillQuoteRequest request, CancellationToken ct);
}

public static class BillQuotePolicy
{
    public const int MaximumLines = 200;

    public static bool Valid(BillQuoteRequest request) =>
        request is { Lines: not null } && request.SessionId != Guid.Empty && request.Lines.Count <= MaximumLines &&
        request.Lines.All(l => l is not null && l.MenuItemId != Guid.Empty &&
            l.UnitMinor is >= 0 and <= BillingCalculator.MaximumMinor && l.Quantity is >= 1 and <= 99);
}
