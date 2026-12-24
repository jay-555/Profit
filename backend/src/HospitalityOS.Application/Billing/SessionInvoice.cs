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

public interface ISessionCheckout
{
    Task<BillingResult<SessionInvoice>> PreviewSessionAsync(BillingScope scope, Guid session,
        SessionPreviewRequest request, CancellationToken ct);
    Task<BillingResult<SessionInvoice>> IssueSessionAsync(BillingScope scope, Guid session,
        SessionIssueRequest request, CancellationToken ct);
}
