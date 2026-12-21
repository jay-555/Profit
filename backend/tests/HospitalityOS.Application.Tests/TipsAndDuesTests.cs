using HospitalityOS.Application.Billing;
using Xunit;

/// <summary>Billing phase 6: a tip kept from the change, and part of a bill left due against the customer.</summary>
public sealed class TipsAndDuesTests
{
    private static readonly PaymentPreferences CashOnly = new(true, false, false, false);
    private static readonly PaymentPreferences CashAndDue = new(true, false, false, false, Due: true);

    [Fact]
    public void TipComesOutOfTheChangeAndNeverChangesTheAmount()
    {
        var paid = PaymentCalculator.CalculateSession(62000, 0, PaymentMethod.Cash, 62000, 70000, CashOnly, tipMinor: 3000);
        Assert.Equal((62000L, 70000L, 5000L, 0L), (paid.AmountMinor, paid.CashTenderedMinor, paid.ChangeMinor, paid.RemainingMinor));
        // The whole change can be a tip.
        Assert.Equal(0L, PaymentCalculator.CalculateSession(62000, 0, PaymentMethod.Cash, 62000, 70000, CashOnly, tipMinor: 8000).ChangeMinor);
    }

    [Theory]
    [InlineData(PaymentMethod.Cash, 70000L, 9000L)]   // tip larger than the change
    [InlineData(PaymentMethod.Cash, 70000L, -1L)]     // negative tip
    [InlineData(PaymentMethod.Upi, null, 100L)]       // tips are cash only for now
    public void ImpossibleTipsAreRefused(PaymentMethod method, long? tender, long tip)
    {
        var prefs = new PaymentPreferences(true, true, false, false);
        Assert.Throws<ArgumentException>(() => PaymentCalculator.CalculateSession(62000, 0, method, 62000, tender, prefs, tip));
    }

    [Fact]
    public void DueNeedsTheOwnerSwitchAndTakesNoCash()
    {
        Assert.Throws<ArgumentException>(() => PaymentCalculator.CalculateSession(62000, 0, PaymentMethod.Due, 20000, null, CashOnly));
        Assert.Throws<ArgumentException>(() => PaymentCalculator.CalculateSession(62000, 0, PaymentMethod.Due, 20000, 20000, CashAndDue));
        var due = PaymentCalculator.CalculateSession(62000, 42000, PaymentMethod.Due, 20000, null, CashAndDue);
        Assert.Equal((20000L, (long?)null, 0L, 0L), (due.AmountMinor, due.CashTenderedMinor, due.ChangeMinor, due.RemainingMinor));
    }

    [Fact]
    public void RecordedCashShowsTheTipItKept()
    {
        var p = new RecordedPayment(Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), PaymentMethod.Cash, 62000, 70000, 5000, 0, 1, Guid.NewGuid(), DateTimeOffset.UnixEpoch);
        Assert.Equal(3000L, p.TipMinor);
        Assert.Equal(0L, (p with { Method = PaymentMethod.Due, CashTenderedMinor = null, ChangeMinor = 0 }).TipMinor);
    }

    private static SessionCashSettleRequest Settle(long amount, long tender, long tip = 0, long due = 0, Guid? dueOp = null)
        => new(Guid.NewGuid(), 0, Guid.NewGuid(), amount, tender, Guid.NewGuid(), tip, due, dueOp);

    [Fact]
    public void OneStepSettleAcceptsCashTipAndDueCombinations()
    {
        Assert.True(Settle(62000, 62000).Valid);
        Assert.True(Settle(62000, 70000, tip: 3000).Valid);
        Assert.True(Settle(42000, 50000, tip: 1000, due: 20000, dueOp: Guid.NewGuid()).Valid);
        Assert.True(Settle(0, 0, due: 62000).Valid); // all of it due
    }

    [Fact]
    public void OneStepSettleRefusesInconsistentRequests()
    {
        Assert.False(Settle(62000, 64000, tip: 3000).Valid);            // cash does not cover amount + tip
        Assert.False(Settle(0, 0).Valid);                               // nothing paid or due
        Assert.False(Settle(0, 500, due: 62000).Valid);                 // cash received with nothing to pay in cash
        Assert.False(Settle(0, 0, tip: 100, due: 62000).Valid);         // a tip needs cash
        Assert.False(Settle(42000, 42000, due: 20000).Valid);           // cash and due need two operation ids
        Assert.False(Settle(62000, 62000, dueOp: Guid.NewGuid()).Valid); // a due id with no due
        var same = Settle(42000, 42000, due: 20000);
        Assert.False((same with { DueOperationId = same.PaymentOperationId }).Valid);
        Assert.False(Settle(-1, 0, due: 62000).Valid);
    }

    [Fact]
    public void CollectingADueNeedsCashThatCoversIt()
    {
        Assert.True(new DueCollectRequest(Guid.NewGuid(), 1500, 2000).Valid);
        Assert.False(new DueCollectRequest(Guid.NewGuid(), 1500, 1000).Valid);
        Assert.False(new DueCollectRequest(Guid.NewGuid(), 0, 0).Valid);
        Assert.False(new DueCollectRequest(Guid.Empty, 1500, 1500).Valid);
    }

    [Fact]
    public void BillRulesWithoutTheDuesUpdateLeaveDuesUnknown()
    {
        Assert.Null(BillingRules.Legacy.DuesEnabled);
        Assert.True((BillingRules.Legacy with { DuesEnabled = true }).DuesEnabled);
    }
}
