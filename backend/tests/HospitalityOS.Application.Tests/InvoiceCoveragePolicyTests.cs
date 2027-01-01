using HospitalityOS.Application.Billing;
using Xunit;

namespace HospitalityOS.Application.Tests;

public sealed class InvoiceCoveragePolicyTests
{
    private static readonly Guid Session = Guid.NewGuid();
    private static readonly InvoiceRound First = new(Session, Guid.NewGuid(), 4, "confirmed", false, true);
    private static readonly InvoiceRound Second = new(Session, Guid.NewGuid(), 2, "confirmed", false, true);
    private static readonly GstPolicy Food = new(GstTreatment.IntraState, GstPriceMode.Exclusive, 250, 250, 0);

    private static BillingResult<IReadOnlyList<CoveredOrder>> Resolve(SessionBillingMode mode,
        Guid? orderId, params InvoiceRound[] rounds) =>
        InvoiceCoveragePolicy.Resolve(mode, Session, true, orderId, rounds.Length, rounds);

    private static long Price(IReadOnlyList<CoveredOrder> coverage)
    {
        var items = new Dictionary<Guid, GstInputLine[]>
        {
            [First.OrderId] = new[] { new GstInputLine(Guid.NewGuid(), 10000, 0, 2, Food),
                new GstInputLine(Guid.NewGuid(), 19000, 0, 1, Food) },
            [Second.OrderId] = new[] { new GstInputLine(Guid.NewGuid(), 10000, 0, 2, Food) }
        };
        var lines = coverage.SelectMany(r => items[r.OrderId]).Select(i => new CheckoutLine(i, false)).ToArray();
        return CheckoutCalculator.Calculate(lines, null, 0, PayableRounding.None).PayableMinor;
    }

    [Fact]
    public void LegacyCheckoutPreservesSingleOrderPriceWithAnotherRoundOutstanding()
    {
        var legacy = Resolve(SessionBillingMode.LegacyOrder, First.OrderId, First, Second with {FullyServed=false});
        Assert.Equal(BillingOutcome.Success, legacy.Outcome);
        Assert.Equal(new CoveredOrder(First.OrderId, First.Version), Assert.Single(legacy.Data!));
        Assert.Equal(40950L, Price(legacy.Data!));
        Assert.Equal("billing_mode_mismatch", Resolve(SessionBillingMode.LegacyOrder, null, First, Second).ErrorCode);
    }

    [Fact]
    public void ConsolidatedVisitRejectsTheSamePartialCheckoutAndRequiresBothServedRounds()
    {
        var partial = Resolve(SessionBillingMode.Consolidated, First.OrderId, First, Second);
        Assert.Equal("billing_mode_mismatch", partial.ErrorCode);
        Assert.Null(partial.Data);
        var waiting = Resolve(SessionBillingMode.Consolidated, null, First, Second with {FullyServed=false});
        Assert.Equal("rounds_not_ready", waiting.ErrorCode);
        var cancelled = Second with {OrderId=Guid.NewGuid(), Status="cancelled", FullyServed=false};
        var ready = Resolve(SessionBillingMode.Consolidated, null, Second, cancelled, First);
        Assert.Equal(BillingOutcome.Success, ready.Outcome);
        Assert.Equal(61950L, Price(ready.Data!));
        Assert.Equal(Resolve(SessionBillingMode.Consolidated, null, First, Second).Data!.ToArray(), ready.Data!.ToArray());
        Assert.Contains(new CoveredOrder(Second.OrderId, Second.Version), ready.Data!);
        Assert.Equal(2, ready.Data!.Count);
    }

    [Fact]
    public void ModeCannotBeInferredFromRoundCountOrInconsistentSnapshots()
    {
        const SessionBillingMode mode = SessionBillingMode.Consolidated;
        Assert.Equal("billing_mode_mismatch", Resolve(mode, First.OrderId, First).ErrorCode);
        Assert.Equal("billing_mode_unknown", Resolve(SessionBillingMode.Unknown, First.OrderId, First).ErrorCode);
        Assert.Equal("unresolved_round", Resolve(mode, null, First, Second with {Status="draft"}).ErrorCode);
        Assert.Equal("unresolved_round", Resolve(mode, null, First, Second with {Status="completed"}).ErrorCode);
        Assert.Equal("already_billed", Resolve(mode, null, First, Second with {HasInvoice=true}).ErrorCode);
        Assert.Equal("invalid_coverage_snapshot", Resolve(mode, null, First, First).ErrorCode);
        Assert.Equal("invalid_coverage_snapshot", Resolve(mode, null, First, Second with {SessionId=Guid.NewGuid()}).ErrorCode);
        Assert.Equal("invalid_coverage_snapshot", InvoiceCoveragePolicy.Resolve(mode, Session, true, null, 2, new[]{First}).ErrorCode);
        Assert.Equal("session_closed", InvoiceCoveragePolicy.Resolve(mode, Session, false, null, 1, new[]{First}).ErrorCode);
        Assert.Equal("rounds_not_ready", Resolve(mode, null, First with {Status="cancelled"}).ErrorCode);
    }

    [Fact]
    public void PartialCashLeavesTheOutstandingBalance()
    {
        var methods = new PaymentPreferences(true, true, false, false);
        var partial = PaymentCalculator.Calculate(61950, 0, PaymentMethod.Cash, 40000, 40000, methods);
        Assert.Equal(21950L, partial.RemainingMinor);
        Assert.Equal(0L, partial.ChangeMinor);
        Assert.Equal(0L, PaymentCalculator.Calculate(40950, 0, PaymentMethod.Upi, 40950, null, methods).RemainingMinor);
    }

    [Fact]
    public void SnapshotPreservesEachLineAndMatchesCombinedEstimate()
    {
        var a = new DiningRound(Session, First.OrderId, 4, "confirmed", "INR",
            [new(Guid.NewGuid(), 10000, 0, 2, Food), new(Guid.NewGuid(), 19000, 0, 1, Food)]);
        var b = new DiningRound(Session, Second.OrderId, 2, "confirmed", "INR",
            [new(Guid.NewGuid(), 10000, 0, 2, Food)]);
        var (estimate, checkout) = SessionPayableCalculator.Snapshot(Session, DateTimeOffset.UtcNow, true, false, 2, [a,b]);
        Assert.NotNull(checkout);
        Assert.Equal(61950L, checkout.PayableMinor);
        Assert.Equal(estimate.ConfirmedPayableMinor, checkout.PayableMinor);
        Assert.Equal(2950L, checkout.Calculation.TaxMinor);
        Assert.Equal(a.Items.Concat(b.Items).Select(i => i.Id).Order(), checkout.Calculation.Lines.Select(l => l.Id).Order());
        var changed = SessionPayableCalculator.Calculate(Session, DateTimeOffset.UtcNow, true, false, 2,
            [a, b with { Version = 3 }]);
        Assert.NotEqual(estimate.Revision, changed.Revision);
    }
}
