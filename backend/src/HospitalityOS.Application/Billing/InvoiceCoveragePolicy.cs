namespace HospitalityOS.Application.Billing;

// The persisted session mode is authoritative. Null orderId selects the session
// route. An order ID selects legacy checkout, even for a one-round session.
public enum SessionBillingMode { Unknown, LegacyOrder, Consolidated }

public sealed record InvoiceRound(Guid SessionId, Guid OrderId, long Version, string Status,
    bool HasInvoice, bool FullyServed);

public sealed record CoveredOrder(Guid OrderId, long Version);

public static class InvoiceCoveragePolicy
{
    // Invoke after authorization and operation replay. The repository must derive
    // FullyServed from nonempty, current-version KOT coverage for every item.
    public static BillingResult<IReadOnlyList<CoveredOrder>> Resolve(
        SessionBillingMode mode, Guid sessionId, bool active, Guid? orderId,
        int expectedCount, IReadOnlyList<InvoiceRound> snapshot)
    {
        ArgumentNullException.ThrowIfNull(snapshot);
        if (sessionId == Guid.Empty || orderId == Guid.Empty)
            return new(BillingOutcome.Invalid, ErrorCode: "invalid_scope");
        if (mode is not (SessionBillingMode.LegacyOrder or SessionBillingMode.Consolidated))
            return new(BillingOutcome.Unavailable, ErrorCode: "billing_mode_unknown");
        if ((mode == SessionBillingMode.LegacyOrder) != orderId.HasValue)
            return new(BillingOutcome.Conflict, ErrorCode: "billing_mode_mismatch");
        if (!active)
            return new(BillingOutcome.Conflict, ErrorCode: "session_closed");
        if (expectedCount != snapshot.Count || snapshot.Any(r => r.SessionId != sessionId ||
            r.OrderId == Guid.Empty || r.Version < 0) ||
            snapshot.Select(r => r.OrderId).Distinct().Count() != snapshot.Count)
            return new(BillingOutcome.Unavailable, ErrorCode: "invalid_coverage_snapshot");

        var selected = orderId.HasValue ? snapshot.Where(r => r.OrderId == orderId).ToArray() : snapshot;
        if (orderId.HasValue && selected.Count == 0)
            return new(BillingOutcome.NotFound, ErrorCode: "order_not_found");
        if (selected.Any(r => r.HasInvoice))
            return new(BillingOutcome.Conflict, ErrorCode: "already_billed");
        if (selected.Any(r => r.Status is not ("confirmed" or "cancelled")))
            return new(BillingOutcome.Conflict, ErrorCode: "unresolved_round");

        var confirmed = selected.Where(r => r.Status == "confirmed").ToArray();
        if (confirmed.Length == 0 || confirmed.Any(r => !r.FullyServed))
            return new(BillingOutcome.Conflict, ErrorCode: "rounds_not_ready");

        var coverage = confirmed.OrderBy(r => r.OrderId)
            .Select(r => new CoveredOrder(r.OrderId, r.Version)).ToArray();
        return new(BillingOutcome.Success, Array.AsReadOnly(coverage));
    }
}
