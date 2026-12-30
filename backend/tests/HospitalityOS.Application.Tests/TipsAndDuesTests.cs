using System.Security.Cryptography;
using System.Text.Json;
using HospitalityOS.Application.Billing;
using HospitalityOS.Infrastructure.Persistence;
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
    [InlineData(PaymentMethod.Upi, null, -1L)]
    [InlineData(PaymentMethod.Due, null, 100L)]       // nothing is paid now, so nothing can be tipped
    public void ImpossibleTipsAreRefused(PaymentMethod method, long? tender, long tip)
    {
        var prefs = new PaymentPreferences(true, true, false, false, Due: true);
        Assert.Throws<ArgumentException>(() => PaymentCalculator.CalculateSession(62000, 0, method, 62000, tender, prefs, tip));
    }

    [Theory]
    [InlineData(PaymentMethod.Upi)]
    [InlineData(PaymentMethod.DebitCard)]
    [InlineData(PaymentMethod.CreditCard)]
    [InlineData(PaymentMethod.Other)]
    public void ATipOnTopNeverPaysTheBill(PaymentMethod method)
    {
        var prefs = new PaymentPreferences(true, true, true, true, Other: true);
        var paid = PaymentCalculator.CalculateSession(62000, 0, method, 60000, null, prefs, tipMinor: 5000);
        Assert.Equal((60000L, (long?)null, 0L, 2000L), (paid.AmountMinor, paid.CashTenderedMinor, paid.ChangeMinor, paid.RemainingMinor));
    }

    [Fact]
    public void OtherNeedsTheOwnerSwitchAndAShortNote()
    {
        Assert.Throws<ArgumentException>(() => PaymentCalculator.CalculateSession(62000, 0, PaymentMethod.Other, 62000, null, CashOnly));
        RecordPaymentRequest Pay(PaymentMethod method, string? note) => new(Guid.NewGuid(), Guid.NewGuid(), 0, method, 62000, null, Note: note);
        Assert.True(Pay(PaymentMethod.Other, "Paytm wallet").ValidNote);
        foreach (var note in new[] { null, "", " ", " Wallet", "a\nb", new string('x', 41) }) Assert.False(Pay(PaymentMethod.Other, note).ValidNote);
        Assert.True(Pay(PaymentMethod.Upi, null).ValidNote);
        Assert.False(Pay(PaymentMethod.Upi, "Wallet").ValidNote);
    }

    /// <summary>A payment sent before an update and repeated after it must still be recognised as the same one.</summary>
    [Fact]
    public void PaymentFingerprintsFromBeforeThisUpdateStillMatch()
    {
        static string Hash(object value) => Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(value))).ToLowerInvariant();
        var scope = new BillingScope(Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid());
        var r = new RecordPaymentRequest(Guid.NewGuid(), Guid.NewGuid(), 3, PaymentMethod.Cash, 62000, 70000);
        var request = new { r.BillId, r.OperationId, r.ExpectedVersion, r.Method, r.AmountMinor, r.CashTenderedMinor };
        Assert.Equal(Hash(new { scope, request }), BillingRepository.PaymentHash(scope, r));
        Assert.Equal(Hash(new { scope, request, tipMinor = 3000L }), BillingRepository.PaymentHash(scope, r with { TipMinor = 3000 }));
        Assert.NotEqual(BillingRepository.PaymentHash(scope, r with { Note = "Wallet" }), BillingRepository.PaymentHash(scope, r with { Note = "Voucher" }));
    }

    [Fact]
    public void ShiftCloseKeepsChargedTipsOutOfTheCashDrawer()
    {
        var shift = ShiftCloseCalculator.Calculate([("cash", 50000L), ("credit_card", 30000L), ("other: Voucher", 10000L)], 52000, [], 0, [], true,
            tips: 2000, chargedTips: new Dictionary<string, long> { ["credit_card"] = 1500 });
        Assert.Equal((90000L, 52000L, 0L, 2000L), (shift.TenderTotalMinor, shift.CashExpectedMinor, shift.CashVarianceMinor, shift.TipMinor));
        Assert.Equal(1500L, shift.Tenders.Single(t => t.Method == "credit_card").TipMinor);
        Assert.Equal(0L, shift.Tenders.Single(t => t.Method == "other: Voucher").TipMinor);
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
