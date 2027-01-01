using HospitalityOS.Application.Billing;
using HospitalityOS.Application.Reports;
using Xunit;

public sealed class SalesReturnTests
{
    private static readonly ReturnTax[] Gst = [new("CGST", 250, 313), new("SGST", 250, 313)];

    [Fact]
    public void ReturningOneByOneAddsUpToExactlyWhatWasCharged()
    {
        // 3 dishes for 131.27, which does not divide by three.
        var parts = Enumerable.Range(0, 3).Select(already => SalesReturnRules.Amounts(13127, Gst, 3, already, 1)).ToArray();
        Assert.Equal(13127, parts.Sum(p => p.TotalMinor));
        Assert.Equal((313L, 313L), (parts.Sum(p => p.Taxes[0].AmountMinor), parts.Sum(p => p.Taxes[1].AmountMinor)));
        Assert.All(parts, p => Assert.Equal(p.TotalMinor, p.TaxableMinor + p.Taxes.Sum(t => t.AmountMinor)));
        var whole = SalesReturnRules.Amounts(13127, Gst, 3, 0, 3);
        Assert.Equal((13127L, 12501L), (whole.TotalMinor, whole.TaxableMinor));
        Assert.Equal(whole.TotalMinor, parts[0].TotalMinor + SalesReturnRules.Amounts(13127, Gst, 3, 1, 2).TotalMinor);
    }

    [Fact]
    public void TaxIsNeverMoreThanTheRefundAndNoMoreThanWhatWasSoldComesBack()
    {
        var tiny = SalesReturnRules.Amounts(1, [new("CGST", 250, 1), new("SGST", 250, 1)], 1, 0, 1);
        Assert.Equal((0L, 1L), (tiny.TaxableMinor, tiny.Taxes.Sum(t => t.AmountMinor)));
        Assert.Throws<ArgumentOutOfRangeException>(() => SalesReturnRules.Amounts(100, [], 2, 1, 2));
        Assert.Throws<ArgumentOutOfRangeException>(() => SalesReturnRules.Amounts(100, [], 2, 0, 0));
    }

    [Theory]
    [InlineData("2026-03-31T20:00:00+05:30", "2026-11-30T23:59:00+05:30", true)]
    [InlineData("2026-03-31T20:00:00+05:30", "2026-12-01T00:01:00+05:30", false)]
    [InlineData("2026-04-01T00:30:00+05:30", "2027-11-30T12:00:00+05:30", true)]
    [InlineData("2026-12-29T12:00:00+05:30", "2027-12-01T00:00:00+05:30", false)]
    public void ACreditNoteIsAllowedUntil30NovemberAfterTheFinancialYear(string issued, string now, bool allowed) =>
        Assert.Equal(allowed, SalesReturnRules.WithinGstWindow(DateTimeOffset.Parse(issued), DateTimeOffset.Parse(now)));

    [Fact]
    public void ARequestNeedsDishesAReasonAndAWayToPay()
    {
        var line = Guid.NewGuid();
        var good = new SalesReturnRequest(Guid.NewGuid(), [new(line, 1)], "wrong_dish", null, "cash", 100);
        Assert.True(SalesReturnRules.Valid(good));
        Assert.True(SalesReturnRules.Valid(good with { ReasonCode = "other", Note = "Spilled" }));
        foreach (var bad in new[] { good with { OperationId = Guid.Empty }, good with { Lines = [] }, good with { Lines = [new(line, 0)] },
            good with { Lines = [new(line, 1), new(line, 1)] }, good with { ReasonCode = "other" }, good with { ReasonCode = "because" },
            good with { RefundMethod = "due" }, good with { ExpectedTotalMinor = 0 }, good with { Note = new string('a', 101) }, good with { Note = "a\nb" } })
            Assert.False(SalesReturnRules.Valid(bad));
        Assert.False(SalesReturnRules.Valid(null));
        Assert.Equal(("Wrong dish served: Cold", "Spilled", "Food quality"),
            (SalesReturnRules.Words("wrong_dish", "Cold"), SalesReturnRules.Words("other", "Spilled"), SalesReturnRules.Words("quality", " ")));
    }

    [Fact]
    public void CashGivenBackLowersTheCashExpectedAtClose()
    {
        var report = ShiftCloseCalculator.Calculate([("cash", 50000), ("upi", 20000)], 37000, [("sales_return", 13126, "CN/INV/000001")], 0, [], true, 13126, 13126);
        Assert.Equal((56874L, 36874L, (long?)126L), (report.TenderTotalMinor, report.CashExpectedMinor, report.CashVarianceMinor));
    }
}
