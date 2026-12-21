using HospitalityOS.Application.Billing;
using Xunit;

namespace HospitalityOS.Application.Tests;

public sealed class BillingRulesTests
{
    private readonly Guid session = Guid.NewGuid();
    private static readonly GstPolicy Gst = new(GstTreatment.IntraState, GstPriceMode.Exclusive, 250, 250, 0);

    private DiningRound Round(string status, long unitMinor) =>
        new(session, Guid.NewGuid(), 1, status, "INR", new[] { new GstInputLine(Guid.NewGuid(), unitMinor, 0, 1, Gst) });

    [Fact]
    public void RoundsTheTableEstimateToTheNearestRupeeWithoutChangingTheRevision()
    {
        var rounds = new[] { Round("confirmed", 39000) };
        var plain = SessionPayableCalculator.Snapshot(session, DateTimeOffset.UtcNow, true, false, 1, rounds);
        var rounded = SessionPayableCalculator.Snapshot(session, DateTimeOffset.UtcNow, true, false, 1, rounds, PayableRounding.NearestRupee);
        Assert.Equal(40950L, plain.Estimate.ConfirmedPayableMinor);
        Assert.Equal(41000L, rounded.Estimate.ConfirmedPayableMinor);
        Assert.Equal(50L, rounded.Checkout!.RoundingMinor);
        Assert.Equal(plain.Estimate.Revision, rounded.Estimate.Revision);
    }

    [Theory]
    [InlineData(10049, 10000)]
    [InlineData(10050, 10100)]
    [InlineData(10000, 10000)]
    public void RoundOffStaysWithinHalfARupee(long unitMinor, long expected)
    {
        var line = new CheckoutLine(new GstInputLine(Guid.NewGuid(), unitMinor, 0, 1,
            new(GstTreatment.Exempt, GstPriceMode.Exclusive, 0, 0, 0)), false);
        var result = CheckoutCalculator.Calculate(new[] { line }, null, 0, PayableRounding.NearestRupee);
        Assert.Equal(expected, result.PayableMinor);
        Assert.InRange(result.RoundingMinor, -49, 50);
    }

    [Fact]
    public void TableDiscountIsSpreadOverConfirmedRoundsOnly()
    {
        var rounds = new[] { Round("confirmed", 30000), Round("confirmed", 10000), Round("draft", 50000) };
        var result = SessionPayableCalculator.Checkout(rounds, new(DiscountKind.Percentage, 1000), PayableRounding.NearestRupee);
        Assert.Equal(40000L, result.EnteredSubtotalMinor);
        Assert.Equal(4000L, result.DiscountMinor);
        Assert.Equal(new long[] { 3000, 1000 }.OrderBy(x => x), result.Discounts.Select(x => x.BillMinor).OrderBy(x => x));
        Assert.Equal(37800L, result.PayableMinor);
    }

    [Theory]
    [InlineData(1000, null, 1000, 10000, true)]   // exactly 10%
    [InlineData(1000, null, 1001, 10000, false)]  // one paisa over
    [InlineData(1000, 5000L, 5000, 100000, true)] // at the rupee cap
    [InlineData(1000, 5000L, 5001, 100000, false)]
    [InlineData(0, null, 1, 10000, false)]        // limit 0: no discounts for cashiers
    [InlineData(0, null, 0, 10000, true)]
    public void CashierLimitChecksPercentAndCap(int bps, long? cap, long discount, long eligible, bool allowed)
    {
        Assert.Equal(allowed, DiscountLimitPolicy.WithinCashierLimit(new BillingRules(true, bps, cap), discount, eligible));
    }

    [Fact]
    public void DatabasesWithoutRulesKeepTodaysBehaviour()
    {
        Assert.Equal(PayableRounding.None, BillingRules.Legacy.Rounding);
        Assert.True(DiscountLimitPolicy.WithinCashierLimit(BillingRules.Legacy, 100000, 100000));
    }

    [Theory]
    [InlineData(-1, null)]
    [InlineData(10001, null)]
    [InlineData(500, -1L)]
    public void RejectsImpossibleRules(int bps, long? cap) => Assert.False(new BillingRules(true, bps, cap).Valid);
}
