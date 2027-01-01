using HospitalityOS.Application.Billing;
using Xunit;

namespace HospitalityOS.Application.Tests;

public sealed class SessionPayableCalculatorTests
{
    private readonly Guid session = Guid.NewGuid();
    private DiningRound Round(string status, GstPriceMode mode = GstPriceMode.Exclusive) =>
        new(session, Guid.NewGuid(), 1, status, "INR", new[] {
            new GstInputLine(Guid.NewGuid(), 900, 100, 2, new(GstTreatment.IntraState, mode, 250, 250, 0))
        });

    private SessionEstimate Estimate(params DiningRound[] rounds) =>
        SessionPayableCalculator.Calculate(session, DateTimeOffset.UtcNow, true, false, rounds.Length, rounds);

    [Fact]
    public void CombinesConfirmedRoundsOnceAndKeepsDraftOutsideCheckout()
    {
        var first = Round("confirmed");
        var second = Round("confirmed", GstPriceMode.Inclusive);
        var draft = Round("draft");
        var cancelled = Round("cancelled");
        var result = Estimate(first, second, draft, cancelled);
        var checkout = CheckoutCalculator.Calculate(new[] {
            new CheckoutLine(first.Items.Single(), false), new CheckoutLine(second.Items.Single(), false)
        }, null, 0, PayableRounding.None);
        Assert.Equal(4100L, result.ConfirmedPayableMinor);
        Assert.Equal(checkout.PayableMinor, result.ConfirmedPayableMinor);
        Assert.Equal(2000L, result.DraftSubtotalMinor);
        Assert.Equal(result.Revision, Estimate(cancelled, second, draft, first).Revision);
        Assert.NotEqual(result.Revision, Estimate(first, second, draft with { Version = 2 }, cancelled).Revision);
    }

    [Fact]
    public void MissingConfirmedRoundsDoNotProduceAZeroPayable()
    {
        Assert.Null(Estimate(Round("draft"), Round("cancelled")).ConfirmedPayableMinor);
        Assert.Null(Estimate().ConfirmedPayableMinor);
    }

    [Fact]
    public void RejectsPartialFrozenAndDuplicateSnapshots()
    {
        var r = Round("confirmed");
        Assert.Throws<InvalidOperationException>(() => Estimate(r, r));
        Assert.Throws<InvalidOperationException>(() => Estimate(r, r with { OrderId = Guid.NewGuid() }));
        Assert.Throws<InvalidOperationException>(() => Estimate(r with { SessionId = Guid.NewGuid() }));
        Assert.Throws<InvalidOperationException>(() => Estimate(r with { Currency = "USD" }));
        Assert.Throws<InvalidOperationException>(() => Estimate(r with { Status = "completed" }));
        Assert.Throws<InvalidOperationException>(() => Estimate(r with { Items = Array.Empty<GstInputLine>() }));
        foreach (var (active, billed, count) in new[] { (true, true, 1), (false, false, 1), (true, false, 2) })
            Assert.Throws<InvalidOperationException>(() =>
                SessionPayableCalculator.Calculate(session, DateTimeOffset.UtcNow, active, billed, count, new[] { r }));
    }
}
