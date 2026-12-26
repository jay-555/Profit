namespace HospitalityOS.Application.Billing;

/// <summary>
/// The owner's loyalty rules for the whole restaurant. Configured is false until customer_loyalty.sql is applied; screens then
/// hide points. Points are off until the owner turns them on.
/// </summary>
public sealed record LoyaltyRules(bool Enabled, long SpendPerPointMinor, bool Configured = true)
{
    public static readonly LoyaltyRules Unavailable = new(false, 5000, false);
    public const long MinimumSpendMinor = 100, MaximumSpendMinor = 100_000_000;
    public bool Valid => SpendPerPointMinor is >= MinimumSpendMinor and <= MaximumSpendMinor;
}

public interface ILoyaltyRulesRepository
{
    Task<LoyaltyRules?> GetAsync(Guid tenantId, CancellationToken ct);
    Task<LoyaltyRules?> SaveAsync(Guid tenantId, Guid actorId, LoyaltyRules rules, CancellationToken ct);
}

/// <summary>The money on a settled bill that decides its points. Corrections are the approved voids, comps and refunds.</summary>
public sealed record LoyaltyBill(long TaxableMinor, long TotalMinor, long DueMinor, long VoidedMinor, long RefundedMinor);

public static class LoyaltyPoints
{
    /// <summary>
    /// Whole points for a bill: its amount after discount and before GST, counting only the share that was paid and kept.
    /// The part left due earns nothing. A void records why and a refund returns the money for it, so the larger one counts.
    /// </summary>
    public static long Earned(LoyaltyBill bill, long spendPerPointMinor)
    {
        ArgumentOutOfRangeException.ThrowIfNegativeOrZero(spendPerPointMinor);
        var kept = Math.Min(bill.TotalMinor, bill.TotalMinor - bill.DueMinor - Math.Max(bill.VoidedMinor, bill.RefundedMinor));
        if (kept <= 0 || bill.TaxableMinor <= 0) return 0;
        return (long)decimal.Floor((decimal)bill.TaxableMinor * kept / ((decimal)bill.TotalMinor * spendPerPointMinor));
    }
}
