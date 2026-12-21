namespace HospitalityOS.Application.Billing;

/// <summary>
/// Restaurant-wide bill rules set by the owner. Legacy databases without the rules columns get
/// <see cref="Legacy"/>: no round-off and no discount limit, which is how billing behaved before.
/// </summary>
/// <remarks>DuesEnabled is null until the tips and dues update is applied; dues are then unavailable.</remarks>
public sealed record BillingRules(bool RoundToRupee, int CashierDiscountLimitBps, long? CashierDiscountCapMinor, bool Configured = true,
    bool? DuesEnabled = null)
{
    public static readonly BillingRules Legacy = new(false, 10000, null, false);

    public PayableRounding Rounding => RoundToRupee ? PayableRounding.NearestRupee : PayableRounding.None;

    public bool Valid => CashierDiscountLimitBps is >= 0 and <= 10000
        && CashierDiscountCapMinor is null or (>= 0 and <= BillingCalculator.MaximumMinor);
}

public interface IBillingRulesRepository
{
    Task<BillingRules?> GetAsync(Guid tenantId, CancellationToken ct);
    Task<BillingRules?> SaveAsync(Guid tenantId, Guid actorId, BillingRules rules, CancellationToken ct);
}

public static class DiscountLimitPolicy
{
    /// <summary>
    /// True when a discount of <paramref name="discountMinor"/> on <paramref name="eligibleMinor"/> stays inside the
    /// cashier limit. Staff who can manage the restaurant or apply any discount, and owner-made coupons, skip this check.
    /// </summary>
    public static bool WithinCashierLimit(BillingRules rules, long discountMinor, long eligibleMinor)
    {
        ArgumentNullException.ThrowIfNull(rules);
        if (discountMinor <= 0) return true;
        if (!rules.Configured) return true;
        if (eligibleMinor <= 0) return false;
        if (rules.CashierDiscountCapMinor is long cap && discountMinor > cap) return false;
        // Compare as whole fractions so rounding never lets a cashier past the percentage.
        return (decimal)discountMinor * 10000 <= (decimal)eligibleMinor * rules.CashierDiscountLimitBps;
    }
}
