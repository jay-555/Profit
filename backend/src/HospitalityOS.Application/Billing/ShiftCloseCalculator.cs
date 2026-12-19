namespace HospitalityOS.Application.Billing;

public sealed record ShiftTender(string Method, long AmountMinor, int Count);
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
    bool CorrectionsReady);

public static class ShiftCloseCalculator
{
    public static ShiftCloseReport Calculate(
        IReadOnlyList<(string Method, long AmountMinor)> payments,
        long? cashCountedMinor,
        IReadOnlyList<(string Kind, long AmountMinor, string Reason)> adjustments,
        int openChecks,
        IReadOnlyList<(string Name, int Quantity, long TotalMinor)> items,
        bool correctionsReady)
    {
        if (openChecks < 0) throw new ArgumentOutOfRangeException(nameof(openChecks));
        var grouped = payments
            .GroupBy(p => p.Method)
            .Select(g => new ShiftTender(g.Key, g.Sum(x => x.AmountMinor), g.Count()))
            .OrderBy(t => t.Method, StringComparer.Ordinal)
            .ToArray();
        foreach (var tender in grouped)
        {
            if (tender.AmountMinor < 0 || tender.Count < 1) throw new ArgumentOutOfRangeException(nameof(payments));
        }
        var cashExpected = grouped.Where(t => t.Method == "cash").Sum(t => t.AmountMinor);
        long? variance = cashCountedMinor is long counted ? checked(counted - cashExpected) : null;
        if (cashCountedMinor is < 0) throw new ArgumentOutOfRangeException(nameof(cashCountedMinor));
        var exceptions = adjustments
            .Select(a => new ShiftException(a.Kind, a.AmountMinor, a.Reason))
            .ToArray();
        var sold = items.Select(i => new ShiftItem(i.Name, i.Quantity, i.TotalMinor)).ToArray();
        return new(grouped.Sum(t => t.AmountMinor), grouped, cashExpected, cashCountedMinor, variance, openChecks, exceptions, sold, correctionsReady);
    }
}
