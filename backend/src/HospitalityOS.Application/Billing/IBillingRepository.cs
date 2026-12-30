using System.Text.Json.Serialization;

namespace HospitalityOS.Application.Billing;

// Scope is derived from authenticated server context, never from the request body.
public sealed record BillingScope(Guid TenantId, Guid OutletId, Guid ActorId);
public sealed record RequestedDiscount(DiscountKind Kind, long Value);
public sealed record RequestedItemDiscount(Guid OrderItemId, RequestedDiscount Discount);
public sealed record BillPreviewRequest(Guid OrderId, long ExpectedOrderVersion,
    IReadOnlyList<RequestedItemDiscount> ItemDiscounts, RequestedDiscount? BillDiscount, string? CouponCode = null);
public sealed record BillIssueRequest(BillPreviewRequest Preview, Guid OperationId, string PreviewFingerprint);
public sealed record BillTotals(long SubtotalMinor, long DiscountMinor, long ServiceMinor,
    long TaxableMinor, long TaxMinor, long RoundingMinor, long TotalMinor);
public sealed record BillModifierSnapshot(string GroupName, string OptionName, long UnitMinor);
public sealed record BillLineSnapshot(Guid OrderItemId, string ItemName, string? VariantName,
    int Quantity, long UnitMinor, long ModifierMinor, IReadOnlyList<BillModifierSnapshot> Modifiers,
    long GrossMinor, long ItemDiscountMinor, long BillDiscountMinor, bool BillDiscountEligible,
    long ServiceMinor, long TaxableMinor, long TaxMinor, long TotalMinor,
    GstPolicy Policy, IReadOnlyList<GstComponent> TaxComponents, Guid? SourceOrderId = null,
    int? SoldQuantity = null, bool SplitShare = false,
    // Left out when the dish has none, so bills and fingerprints from before HSN codes read the same.
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? HsnCode = null);
public sealed record BillPreview(Guid OrderId, long OrderVersion, string Currency,
    string CalculationVersion, string PreviewFingerprint, BillTotals Totals,
    IReadOnlyList<BillLineSnapshot> Lines);
public sealed record IssuedBill(Guid Id, Guid? OrderId, long? OrderVersion, string BillNumber,
    string Currency, string Status, long Version, string CalculationVersion,
    BillTotals Totals, IReadOnlyList<BillLineSnapshot> Lines, Guid IssuedBy, DateTimeOffset IssuedAt,
    Guid? SessionId = null, IReadOnlyList<CoveredOrder>? Coverage = null, string? CouponCode = null,
    string? CustomerTagName = null, long? PointsUsed = null, string? Complimentary = null);
public sealed record BillAuditEvent(long Version, string EventType, Guid ActorId, DateTimeOffset OccurredAt);
public sealed record BillAuditPage(IReadOnlyList<BillAuditEvent> Events, int Offset, int Limit, bool HasMore);
public enum BillingOutcome { Success, Created, Invalid, Forbidden, NotFound, Conflict, Unavailable }
public sealed record BillingResult<T>(BillingOutcome Outcome, T? Data = default, string? ErrorCode = null) where T : class;

/// <summary>A bill in invoice history. CustomerPhone is masked to its last four digits.</summary>
public sealed record HistoricalBill(Guid Id,Guid? OrderId,string BillNumber,string Currency,string Status,long TotalMinor,DateTimeOffset IssuedAt,string OrderStatus,bool SessionClosed,Guid? SessionId=null,string? CustomerName=null,string? CustomerPhone=null,bool Complimentary=false,bool Replaced=false);
public sealed record HistoricalBillPage(IReadOnlyList<HistoricalBill> Bills,int Offset,int Limit,bool HasMore);

public interface IBillingRepository
{
    Task<BillingResult<HistoricalBillPage>> HistoryAsync(BillingScope scope,string? number,DateTimeOffset? from,DateTimeOffset? to,string? status,int offset,int limit,CancellationToken ct,string? customerPhone=null);
    Task<BillingResult<BillPreview>> PreviewAsync(BillingScope scope, BillPreviewRequest request, CancellationToken ct);
    Task<BillingResult<IssuedBill>> IssueAsync(BillingScope scope, BillIssueRequest request, CancellationToken ct);
    Task<BillingResult<IssuedBill>> ByOrderAsync(BillingScope scope, Guid orderId, CancellationToken ct);
    Task<BillingResult<IssuedBill>> DetailAsync(BillingScope scope, Guid billId, CancellationToken ct);
    Task<BillingResult<BillAuditPage>> EventsAsync(BillingScope scope, Guid billId, int offset, int limit, CancellationToken ct);
}
