using HospitalityOS.Application.Abstractions.Reports;
using HospitalityOS.Application.Billing;
using HospitalityOS.Application.Reports;
using Xunit;

public sealed class ComplimentaryBillTests
{
    private static readonly string Revision = new('A', 64);
    private static ComplimentaryRequest Ask(string reason = "guest_complaint", string? note = null) =>
        new(Guid.NewGuid(), reason, note, Guid.NewGuid(), Revision);

    [Fact]
    public void AFreeBillNeedsAKnownReasonAndOneWayToFindTheBill()
    {
        Assert.True(ComplimentaryRules.Valid(Ask()));
        Assert.True(ComplimentaryRules.Valid(Ask("other", "Chef's tasting")));
        Assert.True(ComplimentaryRules.Valid(new(Guid.NewGuid(), "long_wait", BillId: Guid.NewGuid())));

        Assert.False(ComplimentaryRules.Valid(null));
        Assert.False(ComplimentaryRules.Valid(Ask("because")));
        Assert.False(ComplimentaryRules.Valid(Ask("other", "  ")));
        Assert.False(ComplimentaryRules.Valid(Ask(note: new string('x', ComplimentaryRules.MaxNote + 1))));
        Assert.False(ComplimentaryRules.Valid(Ask(note: "two\nlines")));
        Assert.False(ComplimentaryRules.Valid(Ask() with { OperationId = Guid.Empty }));
        Assert.False(ComplimentaryRules.Valid(Ask() with { BillId = Guid.NewGuid() }));
        Assert.False(ComplimentaryRules.Valid(Ask() with { ExpectedRevision = "old" }));
        Assert.False(ComplimentaryRules.Valid(new(Guid.NewGuid(), "long_wait")));
    }

    [Fact]
    public void TheReasonReadsWellAndFitsOnTheBill()
    {
        Assert.Equal("Guest complaint", ComplimentaryRules.Words("guest_complaint", " "));
        Assert.Equal("Guest complaint: Cold soup", ComplimentaryRules.Words("guest_complaint", " Cold soup "));
        Assert.Equal("Chef's tasting", ComplimentaryRules.Words("other", "Chef's tasting"));
        // A discount reason can be 120 characters.
        Assert.All(ComplimentaryRules.Reasons.Keys, r => Assert.True(ComplimentaryRules.Words(r, new string('x', ComplimentaryRules.MaxNote)).Length <= 120));
    }

    [Theory]
    [InlineData(DiscountKind.Percentage, 10000)]
    public void EverythingOffLeavesNoTaxAndNoRoundOff(DiscountKind kind, long value)
    {
        var policy = new GstPolicy(GstTreatment.IntraState, GstPriceMode.Exclusive, 250, 250, 0);
        var inclusive = policy with { PriceMode = GstPriceMode.Inclusive };
        var rounds = new[] { new DiningRound(Guid.NewGuid(), Guid.NewGuid(), 1, "confirmed", "INR",
            [new(Guid.NewGuid(), 6033, 0, 3, policy), new(Guid.NewGuid(), 24099, 500, 1, inclusive)]) };
        var bill = SessionPayableCalculator.Checkout(rounds, new(kind, value), PayableRounding.NearestRupee);
        Assert.Equal((6033 * 3 + 24599, 0L, 0L, 0L), (bill.EnteredSubtotalMinor, bill.Calculation.TaxMinor, bill.RoundingMinor, bill.PayableMinor));
        Assert.Equal(bill.EnteredSubtotalMinor, bill.DiscountMinor);
        Assert.All(bill.Calculation.Lines, l => Assert.Equal((0L, 0L), (l.TaxableMinor, l.TotalMinor)));
    }

    [Fact]
    public void OnlyAFreeBillIsPaidWithoutAPayment()
    {
        Assert.True(PaymentCalculator.ValidLedger(0, "paid", 1, []));
        Assert.False(PaymentCalculator.ValidLedger(0, "paid", 2, []));
        Assert.False(PaymentCalculator.ValidLedger(100, "paid", 1, []));
        Assert.False(PaymentCalculator.ValidLedger(0, "issued", 1, []));
        Assert.True(PaymentCalculator.ValidLedger(0, "issued", 0, []));
    }

    [Fact]
    public void FreeBillsAreReportedApartFromDiscounts()
    {
        SalesReport Report(params FreeBillRow[] free) => SalesReportCalculator.Assemble(new(2026, 12, 1), new(2026, 12, 1), Guid.NewGuid(),
            2, 0, 0, 2, 0, 0, 0, 0, 0, 0, [new("Tea", null, 2, 0, 0, 0)], [new("Drinks", 2, 0)], [], [], 0, 0, [], true, true,
            [new("Asha", 2, 0)], [new("In-house", 2, 0)], freeBills: free);
        var report = Report(new("staff_meal", 1, 5000), new("guest_complaint", 1, 42000));
        Assert.Equal(["guest_complaint", "staff_meal"], report.FreeBills!.Select(f => f.Reason));
        Assert.Equal((0L, 0), (report.DiscountMinor, report.DiscountedBillCount));
        Assert.Throws<InvalidOperationException>(() => Report(new FreeBillRow("staff_meal", 3, 5000)));
    }
}
