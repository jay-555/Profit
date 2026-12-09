namespace HospitalityOS.Application.Billing;

public sealed record RecordPaymentRequest(Guid BillId,Guid OperationId,long ExpectedVersion,PaymentMethod Method,long AmountMinor,long? CashTenderedMinor);
public sealed record RecordedPayment(Guid Id,Guid BillId,Guid OperationId,PaymentMethod Method,long AmountMinor,long? CashTenderedMinor,long ChangeMinor,long RemainingMinor,long ResultingBillVersion,Guid RecordedBy,DateTimeOffset RecordedAt);
public sealed record BillPaymentLedger(Guid BillId,string Currency,string Status,long Version,long TotalMinor,long PaidMinor,long RemainingMinor,IReadOnlyList<RecordedPayment> Payments);
public interface IBillPaymentRepository
{
    Task<BillingResult<RecordedPayment>> RecordAsync(BillingScope scope,RecordPaymentRequest request,CancellationToken ct);
    Task<BillingResult<BillPaymentLedger>> LedgerAsync(BillingScope scope,Guid billId,CancellationToken ct);
}
