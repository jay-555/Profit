namespace HospitalityOS.Application.Billing;

public sealed record SalesReturnPick(Guid BillLineId, int Quantity);

/// <summary>
/// Dishes given back on a paid bill. ExpectedTotalMinor is the refund staff saw, so nothing else is paid back.
/// ApprovedBy is set only by the server, after it checked a manager's employee id and PIN.
/// </summary>
public sealed record SalesReturnRequest(Guid OperationId, IReadOnlyList<SalesReturnPick> Lines, string ReasonCode, string? Note,
    string RefundMethod, long ExpectedTotalMinor, Guid? ApprovedBy = null);

public sealed record ReturnTax(string Code, int RateBps, long AmountMinor);
public sealed record ReturnAmounts(long TaxableMinor, IReadOnlyList<ReturnTax> Taxes, long TotalMinor);
/// <summary>One dish on a credit note.</summary>
public sealed record SalesReturnLine(Guid BillLineId, Guid OrderItemId, string Name, int Quantity, long TaxableMinor, long TotalMinor, IReadOnlyList<ReturnTax> TaxComponents);
/// <summary>A saved return: the credit note for one bill. The bill itself is never edited.</summary>
public sealed record SalesReturn(Guid Id, string CreditNoteNumber, DateTimeOffset CreatedAt, string ReasonCode, string? Note, string RefundMethod,
    long TaxableMinor, long TaxMinor, long RoundingMinor, long TotalMinor, IReadOnlyList<SalesReturnLine> Lines);

/// <summary>
/// A dish on the bill and what may still come back. Amounts holds the refund for giving back 1, 2, 3 and so on, with tax.
/// Share is true for a part of a dish on a split bill, which comes back whole or not at all.
/// </summary>
public sealed record ReturnableLine(Guid BillLineId, Guid OrderItemId, string Name, int Quantity, bool Share, int Returned, long TotalMinor, IReadOnlyList<long> Amounts);
/// <summary>Blocked says why nothing can be returned, or is null.</summary>
public sealed record SalesReturnView(Guid BillId, string BillNumber, DateTimeOffset IssuedAt, long TotalMinor, long RoundingMinor, long RefundableMinor,
    string? Blocked, string RefundMethod, IReadOnlyList<ReturnableLine> Lines, IReadOnlyList<SalesReturn> Returns);

public interface ISalesReturns
{
    Task<BillingResult<SalesReturnView>> ReturnsAsync(BillingScope scope, Guid billId, CancellationToken ct);
    Task<BillingResult<SalesReturn>> ReturnAsync(BillingScope scope, Guid billId, SalesReturnRequest request, CancellationToken ct);
}

public static class SalesReturnRules
{
    public const int MaxNote = 100, MaxLines = 200;

    /// <summary>The reasons staff choose from, with the words kept on the credit note and in the reports.</summary>
    public static readonly IReadOnlyDictionary<string, string> Reasons = new Dictionary<string, string>(StringComparer.Ordinal)
    {
        ["wrong_dish"] = "Wrong dish served", ["quality"] = "Food quality", ["not_delivered"] = "Not delivered",
        ["billed_by_mistake"] = "Billed by mistake", ["guest_changed_mind"] = "Guest changed their mind", ["other"] = "Other"
    };
    public static readonly IReadOnlyList<string> RefundMethods = ["cash", "upi", "card", "other"];

    public static bool Valid(SalesReturnRequest? r) =>
        r is not null && r.OperationId != Guid.Empty && r.ReasonCode is not null && Reasons.ContainsKey(r.ReasonCode)
        && r.Note is null or { Length: <= MaxNote } && r?.Note?.Any(char.IsControl) != true
        && (r!.ReasonCode != "other" || !string.IsNullOrWhiteSpace(r.Note))
        && r.RefundMethod is not null && RefundMethods.Contains(r.RefundMethod) && r.ExpectedTotalMinor > 0
        && r.Lines is { Count: >= 1 and <= MaxLines } && r.Lines.All(l => l is { Quantity: > 0 } && l.BillLineId != Guid.Empty)
        && r.Lines.Select(l => l.BillLineId).Distinct().Count() == r.Lines.Count;

    public static string Words(string reasonCode, string? note)
    {
        var reason = Reasons.GetValueOrDefault(reasonCode, reasonCode);
        return string.IsNullOrWhiteSpace(note) ? reason : reasonCode == "other" ? note.Trim() : reason + ": " + note.Trim();
    }

    /// <summary>
    /// The part of a line for the next <paramref name="count"/> of its <paramref name="units"/>, after <paramref name="already"/> came back.
    /// Counting from the start of the line each time means the parts always add up to exactly what was charged.
    /// </summary>
    public static ReturnAmounts Amounts(long totalMinor, IReadOnlyList<ReturnTax> taxes, int units, int already, int count)
    {
        if (units < 1 || already < 0 || count < 1 || already > units - count) throw new ArgumentOutOfRangeException(nameof(count));
        long Upto(long amount, int n) => (long)Math.Round((decimal)amount * n / units, MidpointRounding.AwayFromZero);
        long Part(long amount) => Upto(amount, already + count) - Upto(amount, already);
        var total = Part(totalMinor);
        // A paisa of rounding must never make the tax larger than the refund itself.
        var left = total;
        var parts = taxes.Select(t => { var tax = Math.Min(Part(t.AmountMinor), left); left -= tax; return t with { AmountMinor = tax }; }).ToArray();
        return new(left, parts, total);
    }

    /// <summary>
    /// GST lets a credit note lower the tax until 30 November after the financial year (April to March) of the bill.
    /// </summary>
    public static bool WithinGstWindow(DateTimeOffset issuedAt, DateTimeOffset now)
    {
        static DateOnly Day(DateTimeOffset at) => DateOnly.FromDateTime(at.ToOffset(TimeSpan.FromMinutes(330)).DateTime);
        var bill = Day(issuedAt);
        return Day(now) <= new DateOnly(bill.Month >= 4 ? bill.Year + 1 : bill.Year, 11, 30);
    }
}
