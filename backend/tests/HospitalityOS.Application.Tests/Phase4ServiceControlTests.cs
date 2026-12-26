using HospitalityOS.Application.Billing;
using Xunit;

namespace HospitalityOS.Application.Tests;

public sealed class Phase4ServiceControlTests
{
    [Fact]
    public void CorrectionPolicy_RejectsARefundWithoutAPaymentAndABlankReason()
    {
        Assert.Equal("refund_requires_payment", CorrectionPolicy.Validate("refund", "Customer returned the dish", 500, null, null));
        Assert.Equal("invalid_reason", CorrectionPolicy.Validate("comp", "  ", 500, Guid.NewGuid(), null));
        Assert.Null(CorrectionPolicy.Validate("void", "Sent twice", 12500, Guid.NewGuid(), null));
    }

    [Fact]
    public void CorrectionPolicy_StopsTheRequesterApprovingTheirOwnCorrection()
    {
        var person = Guid.NewGuid();
        var manager = Guid.NewGuid();
        Assert.False(CorrectionPolicy.CanApprove(person, person, true));
        Assert.False(CorrectionPolicy.CanApprove(person, manager, false));
        Assert.True(CorrectionPolicy.CanApprove(person, manager, true));
    }

    [Fact]
    public void CorrectionPolicy_KeepsAdjustmentsInsideTheOriginalAmount()
    {
        Assert.True(CorrectionPolicy.WithinSource(1000, 400, 600));
        Assert.False(CorrectionPolicy.WithinSource(1000, 400, 601));
        Assert.False(CorrectionPolicy.WithinSource(1000, 1000, 1));
    }

    [Fact]
    public void ShiftClose_ReconcilesAKnownCashAndUpiFixture()
    {
        var report = ShiftCloseCalculator.Calculate(
            [("cash", 10_000), ("upi", 5_000), ("cash", 2_500)],
            9_800,
            [("void", 1_500, "Duplicate plate")],
            1,
            [("Paneer", 2, 25_000)],
            true);

        Assert.Equal(17_500, report.TenderTotalMinor);
        Assert.Equal(12_500, report.CashExpectedMinor);
        Assert.Equal(-2_700, report.CashVarianceMinor);
        Assert.Equal(1, report.OpenChecks);
        Assert.Equal("Duplicate plate", report.Exceptions[0].Reason);
        Assert.Equal(2, report.Items[0].Quantity);
        Assert.Contains(report.Tenders, t => t.Method == "cash" && t.Count == 2 && t.AmountMinor == 12_500);
    }

    [Fact]
    public void PrintJob_RetriesAFailureOntoTheSameJob()
    {
        Assert.Equal("printed", PrintJobPolicy.Next(null, "printed"));
        Assert.Equal("failed", PrintJobPolicy.Next("queued", "failed"));
        Assert.Equal("printed", PrintJobPolicy.Next("failed", "printed"));
        Assert.Equal("failed", PrintJobPolicy.Next("failed", "failed"));
        Assert.Null(PrintJobPolicy.Next("printed", "failed"));
        Assert.Null(PrintJobPolicy.Next("printed", "queued"));
    }
}
