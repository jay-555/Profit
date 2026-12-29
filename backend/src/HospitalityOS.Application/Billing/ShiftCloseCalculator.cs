namespace HospitalityOS.Application.Billing;

/// <summary>TipMinor is what was charged on top by UPI, card or other payments, so amount plus tip is what the machine shows.</summary>
public sealed record ShiftTender(string Method, long AmountMinor, int Count, long TipMinor = 0);
public sealed record ShiftException(string Kind, long AmountMinor, string Reason);
public sealed record ShiftItem(string Name, int Quantity, long TotalMinor);
public sealed record ShiftCloseReport(
    long TenderTotalMinor,
    IReadOnlyList<ShiftTender> Tenders,
    long CashExpectedMinor,
    long? CashCountedMinor,
    long? CashVarianceMinor,
    int OpenChecks,
    IReadOnlyList<ShiftException> Exceptions,
    IReadOnlyList<ShiftItem> Items,
    bool CorrectionsReady, long RefundMinor = 0, long TipMinor = 0, long CreditMinor = 0);

public static class ShiftCloseCalculator
{
    public static ShiftCloseReport Calculate(
        IReadOnlyList<(string Method, long AmountMinor)> payments,
        long? cashCountedMinor,
        IReadOnlyList<(string Kind, long AmountMinor, string Reason)> adjustments,
        int openChecks,
        IReadOnlyList<(string Name, int Quantity, long TotalMinor)> items,
        bool correctionsReady, long refunds = 0, long cashRefunds = 0, long tips = 0,
        IReadOnlyDictionary<string, long>? chargedTips = null)
    {
        if (openChecks < 0) throw new ArgumentOutOfRangeException(nameof(openChecks));
        var grouped = payments
            .GroupBy(p => p.Method)
            .Select(g => new ShiftTender(g.Key, g.Sum(x => x.AmountMinor), g.Count(), chargedTips?.GetValueOrDefault(g.Key) ?? 0))
            .OrderBy(t => t.Method, StringComparer.Ordinal)
            .ToArray();
        foreach (var tender in grouped)
        {
            if (tender.AmountMinor < 0 || tender.Count < 1) throw new ArgumentOutOfRangeException(nameof(payments));
        }
        var credit = grouped.Where(t => t.Method == "due").Sum(t => t.AmountMinor);
        var cashExpected = checked(grouped.Where(t => t.Method == "cash").Sum(t => t.AmountMinor) + tips - cashRefunds);
        long? variance = cashCountedMinor is long counted ? checked(counted - cashExpected) : null;
        if (cashCountedMinor is < 0) throw new ArgumentOutOfRangeException(nameof(cashCountedMinor));
        var exceptions = adjustments
            .Select(a => new ShiftException(a.Kind, a.AmountMinor, a.Reason))
            .ToArray();
        var sold = items.Select(i => new ShiftItem(i.Name, i.Quantity, i.TotalMinor)).ToArray();
        return new(checked(grouped.Sum(t => t.AmountMinor) - credit - refunds), grouped, cashExpected,
            cashCountedMinor, variance, openChecks, exceptions, sold, correctionsReady, refunds, tips, credit);
    }
}
