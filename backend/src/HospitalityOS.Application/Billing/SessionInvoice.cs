namespace HospitalityOS.Application.Billing;

public sealed record SessionPreviewRequest(Guid RequestId, string ExpectedRevision);
public sealed record SessionIssueRequest(Guid RequestId, Guid OperationId, string PreviewFingerprint);
public sealed record SessionBillLine(Guid OrderId, BillLineSnapshot Line);
public sealed record SessionInvoice(Guid SessionId, Guid RequestId, string Revision, string Currency,
    string CalculationVersion, IReadOnlyList<CoveredOrder> Coverage, IReadOnlyList<SessionBillLine> Lines,
    BillTotals Totals, string PreviewFingerprint, Guid? BillId = null, string? BillNumber = null,
    Guid? IssuedBy = null, DateTimeOffset? IssuedAt = null);

public interface ISessionCheckout
{
    Task<BillingResult<SessionInvoice>> PreviewSessionAsync(BillingScope scope, Guid session,
        SessionPreviewRequest request, CancellationToken ct);
    Task<BillingResult<SessionInvoice>> IssueSessionAsync(BillingScope scope, Guid session,
        SessionIssueRequest request, CancellationToken ct);
}
