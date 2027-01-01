using HospitalityOS.Application.Abstractions.Reports;
using HospitalityOS.Application.Reports;
using Xunit;

namespace HospitalityOS.Application.Tests;

public sealed class SalesReportCalculatorTests
{
    [Fact]
    public void RejectsAnInvertedOrOversizedDateRange()
    {
        Assert.Equal("The end date cannot be before the start date.", SalesReportCalculator.ValidateRange(new(2026, 12, 22), new(2026, 12, 21)));
        Assert.Equal("Choose a date range of 366 days or fewer.", SalesReportCalculator.ValidateRange(new(2025, 1, 1), new(2026, 1, 2)));
        Assert.Null(SalesReportCalculator.ValidateRange(new(2026, 12, 1), new(2026, 12, 22)));
    }

    [Fact]
    public void ReconcilesSettledLinesRoundOffIssuedTaxAndPayments()
    {
        var outlet = Guid.NewGuid();
        var report = SalesReportCalculator.Assemble(
            new(2026, 12, 22), new(2026, 12, 22), outlet,
            settledBillCount: 1, settledBillTotalMinor: 36_500, settledRoundingMinor: -40,
            issuedBillCount: 2, issuedTaxableMinor: 44_800, issuedTaxMinor: 2_240, issuedRoundingMinor: -40, issuedTotalMinor: 47_000,
            discountMinor: 1_200, discountedBillCount: 1,
            items:
            [
                new("Dal Makhani", null, 1, 24_000, 1_200, 25_200),
                new("Butter Naan", null, 2, 10_800, 540, 11_340)
            ],
            categories: [new("Mains", 3, 36_540)],
            gst:
            [
                new(500, 44_800, 1_120, 1_120, 0, 2_240)
            ],
            payments: [new("cash", 1, 20_000), new("upi", 1, 16_500)],
            dueCollectedMinor: 0, dueCollectedCount: 0,
            corrections: [new("void", 1, 500)],
            correctionsReady: true, duesReady: true,
            waiters: [new("Unassigned", 1, 36_500)],
            channels: [new("In-house", 1, 36_500)]);

        Assert.Equal(36_540, report.SettledLineTotalMinor);
        Assert.Equal(36_500, report.SettledBillTotalMinor);
        Assert.Equal(2_240, report.IssuedTaxMinor);
        Assert.Equal(1_120, report.GstCgstMinor);
        Assert.Equal(1_120, report.GstSgstMinor);
        Assert.Equal(36_500, report.PaymentTotalMinor);
        Assert.Equal("Butter Naan", report.Items[1].Name);
        Assert.Equal("void", report.Corrections[0].Kind);
    }

    [Fact]
    public void RejectsItemTotalsThatDoNotMatchSettledBills()
    {
        var error = Assert.Throws<InvalidOperationException>(() => SalesReportCalculator.Assemble(
            new(2026, 12, 22), new(2026, 12, 22), Guid.NewGuid(),
            1, 100, 0, 1, 100, 0, 0, 100, 0, 0,
            [new("Tea", null, 1, 90, 0, 90)],
            [new("Drinks", 1, 90)],
            [new(0, 100, 0, 0, 0, 0)],
            [new("cash", 1, 100)],
            0, 0, [], true, true));
        Assert.Contains("round-off", error.Message);
    }
}
