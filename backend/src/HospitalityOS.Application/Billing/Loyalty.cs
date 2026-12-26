namespace HospitalityOS.Application.Billing;

/// <summary>
/// The owner's loyalty rules for the whole restaurant: the spend that gives a point, what a point is worth, the fewest points
/// that can be used at once, and the largest share of a bill they may pay (basis points, 5000 = half). Configured is false until customer_loyalty.sql is applied; screens then
/// hide points. Points are off until the owner turns them on.
/// </summary>
public sealed record LoyaltyRules(bool Enabled, long SpendPerPointMinor, long PointValueMinor = 100, long MinRedeemPoints = 50,
    int MaxRedeemBps = 5000, bool Configured = true)
{
    public static readonly LoyaltyRules Unavailable = new(false, 5000, Configured: false);
    public const long MinimumSpendMinor = 100, MaximumSpendMinor = 100_000_000;
    public bool Valid => SpendPerPointMinor is >= MinimumSpendMinor and <= MaximumSpendMinor
        && PointValueMinor is >= 1 and <= 1_000_000 && MinRedeemPoints is >= 1 and <= 1_000_000 && MaxRedeemBps is >= 1 and <= 10000;

    /// <summary>The most points that can go on a bill of this subtotal, or 0 when that is fewer than the owner's minimum.</summary>
    public long Usable(long balance, long subtotalMinor)
    {
        if (!Enabled || balance <= 0 || subtotalMinor <= 0) return 0;
        var points = Math.Min(balance, (long)((decimal)subtotalMinor * MaxRedeemBps / 10000 / PointValueMinor));
        return points >= MinRedeemPoints ? points : 0;
    }
}

/// <summary>What the bill screen offers: the customer's balance, and the points that can go on this bill with the discount they give.</summary>
public sealed record PointsOffer(long Balance, long Usable, long DiscountMinor, long MinRedeemPoints);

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

    /// <summary>Used points to give back when part of the bill was voided or refunded: the same share, and all of them for the whole bill.</summary>
    public static long Returned(long used, long correctedMinor, long billMinor)
    {
        if (used <= 0 || correctedMinor <= 0) return 0;
        return correctedMinor >= billMinor ? used : (long)((decimal)used * correctedMinor / billMinor);
    }

    /// <summary>Shares the used points between split bills in step with their discounts, so the parts add up to the points used.</summary>
    public static IReadOnlyList<long> Share(long used, IReadOnlyList<long> discounts)
    {
        var total = discounts.Sum();
        var shares = new long[discounts.Count];
        if (total <= 0) return shares;
        long sum = 0, given = 0;
        for (var i = 0; i < shares.Length; i++)
        {
            sum += discounts[i];
            shares[i] = (long)((decimal)used * sum / total) - given;
            given += shares[i];
        }
        return shares;
    }
}
