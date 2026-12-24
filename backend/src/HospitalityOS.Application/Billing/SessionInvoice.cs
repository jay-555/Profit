namespace HospitalityOS.Application.Billing;

/// <summary>A bill discount typed at the table bill. Percentage values are basis points (1000 = 10%).</summary>
public sealed record SessionDiscount(DiscountKind Kind, long Value, string? Reason = null);
public sealed record SessionPreviewRequest(Guid RequestId, string ExpectedRevision, SessionDiscount? Discount = null, string? CouponCode = null);
public sealed record SessionIssueRequest(Guid RequestId, Guid OperationId, string PreviewFingerprint, SessionDiscount? Discount = null, string? CouponCode = null);
public sealed record SessionBillLine(Guid OrderId, BillLineSnapshot Line);
public sealed record SessionInvoice(Guid SessionId, Guid RequestId, string Revision, string Currency,
    string CalculationVersion, IReadOnlyList<CoveredOrder> Coverage, IReadOnlyList<SessionBillLine> Lines,
    BillTotals Totals, string PreviewFingerprint, Guid? BillId = null, string? BillNumber = null,
    Guid? IssuedBy = null, DateTimeOffset? IssuedAt = null, SessionDiscount? Discount = null, string? CouponCode = null);

public sealed record SessionSplitRequest(Guid OperationId, string Kind, int Count,
    Guid? RequestId = null, string? ExpectedRevision = null, Guid? BillId = null,
    SessionDiscount? Discount = null, string? CouponCode = null,
    IReadOnlyList<ItemSplitAssignment>? Assignments = null);
public sealed record SessionSplitBill(Guid BillId, string BillNumber, int Index, long TotalMinor, string Status);
public sealed record SessionSplitResult(Guid SessionId, Guid SplitId, string Kind, int Count,
    IReadOnlyList<SessionSplitBill> Bills, bool CanUndo);
public sealed record SessionSplitUndoRequest(Guid OperationId);

public interface ISessionCheckout
{
    Task<BillingResult<SessionInvoice>> PreviewSessionAsync(BillingScope scope, Guid session,
        SessionPreviewRequest request, CancellationToken ct);
    Task<BillingResult<SessionInvoice>> IssueSessionAsync(BillingScope scope, Guid session,
        SessionIssueRequest request, CancellationToken ct);
    Task<BillingResult<SessionSplitResult>> SplitSessionAsync(BillingScope scope, Guid session,
        SessionSplitRequest request, CancellationToken ct)
        => Task.FromResult(new BillingResult<SessionSplitResult>(BillingOutcome.Unavailable));
    Task<BillingResult<SessionSplitResult>> UndoSplitAsync(BillingScope scope, Guid session,
        SessionSplitUndoRequest request, CancellationToken ct)
        => Task.FromResult(new BillingResult<SessionSplitResult>(BillingOutcome.Unavailable));
}
