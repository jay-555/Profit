using System.Security.Cryptography;
using System.Text.Json;

namespace HospitalityOS.Application.Billing;

// Only for a complete, authorized server snapshot. Never bind these inputs to HTTP.
public sealed record DiningRound(Guid SessionId, Guid OrderId, long Version, string Status,
    string Currency, IReadOnlyList<GstInputLine> Items);

public sealed record SessionEstimate(Guid SessionId, DateTimeOffset AsOf, string Revision,
    string CalculationVersion, long DraftSubtotalMinor, long? ConfirmedPayableMinor);

public interface ISessionPayableRepository
{
    Task<BillingResult<SessionEstimate>> EstimateAsync(BillingScope scope, Guid sessionId, CancellationToken ct);
}

public static class SessionPayableCalculator
{
    public static SessionEstimate Calculate(Guid sessionId, DateTimeOffset asOf, bool active,
        bool hasInvoice, int expectedOrders, IReadOnlyList<DiningRound> rounds) =>
        Snapshot(sessionId, asOf, active, hasInvoice, expectedOrders, rounds).Estimate;

    public static (SessionEstimate Estimate, CheckoutCalculation? Checkout) Snapshot(Guid sessionId,
        DateTimeOffset asOf, bool active, bool hasInvoice, int expectedOrders, IReadOnlyList<DiningRound> rounds,
        PayableRounding rounding = PayableRounding.None)
    {
        ArgumentNullException.ThrowIfNull(rounds);
        if (!active || hasInvoice || sessionId == Guid.Empty || asOf == default || expectedOrders != rounds.Count)
            throw new InvalidOperationException("A complete active, unbilled session is required.");

        var orders = new HashSet<Guid>();
        var items = new HashSet<Guid>();
        var drafts = new List<BillingInputLine>();
        var confirmed = new List<CheckoutLine>();
        foreach (var round in rounds)
        {
            if (round.SessionId != sessionId || round.OrderId == Guid.Empty || !orders.Add(round.OrderId)
                || round.Version < 0 || round.Currency != "INR" || round.Items is null
                || round.Status is not ("draft" or "confirmed" or "cancelled"))
                throw new InvalidOperationException("Unsupported or inconsistent dining round.");
            if (round.Status == "cancelled") continue;
            if (round.Status == "confirmed" && round.Items.Count == 0)
                throw new InvalidOperationException("Missing confirmed items.");

            foreach (var item in round.Items)
            {
                if (!items.Add(item.Id)) throw new InvalidOperationException("Duplicate order item.");
                if (round.Status == "draft")
                    drafts.Add(new(item.Id, item.UnitMinor, item.ModifierMinor, item.Quantity, 0));
                else
                    confirmed.Add(new(item, false));
            }
        }

        var subtotal = drafts.Count == 0 ? 0L : BillingCalculator.Calculate(drafts, 0, 0).SubtotalMinor;
        // Apply the same checkout policy once across all confirmed lines, including unserved rounds.
        var checkout = confirmed.Count == 0 ? null : CheckoutCalculator.Calculate(confirmed, null, 0, rounding);
        var revision = SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new
        {
            sessionId, CheckoutCalculator.CalculationVersion,
            orders = rounds.OrderBy(r => r.OrderId).Select(r => new
            {
                r.OrderId, r.Version, r.Status, r.Currency, items = r.Items.OrderBy(i => i.Id)
            })
        }));
        return (new(sessionId, asOf, Convert.ToHexString(revision), CheckoutCalculator.CalculationVersion, subtotal, checkout?.PayableMinor), checkout);
    }

    /// <summary>
    /// The bill for the confirmed rounds of a snapshot that <see cref="Snapshot"/> already accepted, with an optional
    /// bill discount spread over every confirmed line.
    /// </summary>
    public static CheckoutCalculation Checkout(IReadOnlyList<DiningRound> rounds, DiscountRule? discount, PayableRounding rounding)
    {
        ArgumentNullException.ThrowIfNull(rounds);
        var lines = rounds.Where(r => r.Status == "confirmed")
            .SelectMany(r => r.Items.Select(item => new CheckoutLine(item, discount is not null))).ToArray();
        return CheckoutCalculator.Calculate(lines, discount, 0, rounding);
    }
}
