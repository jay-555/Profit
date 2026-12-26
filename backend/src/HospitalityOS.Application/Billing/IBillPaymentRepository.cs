namespace HospitalityOS.Application.Billing;

public sealed record RecordPaymentRequest(Guid BillId,Guid OperationId,long ExpectedVersion,PaymentMethod Method,long AmountMinor,long? CashTenderedMinor);
public sealed record RecordedPayment(Guid Id,Guid BillId,Guid OperationId,PaymentMethod Method,long AmountMinor,long? CashTenderedMinor,long ChangeMinor,long RemainingMinor,long ResultingBillVersion,Guid RecordedBy,DateTimeOffset RecordedAt)
{
    /// <summary>Change the guest left as a tip: cash received minus the amount and the change returned. Zero for other methods.</summary>
    public long TipMinor => Method == PaymentMethod.Cash && CashTenderedMinor is long tender ? tender - AmountMinor - ChangeMinor : 0;
}
public sealed record BillPaymentLedger(Guid BillId,string Currency,string Status,long Version,long TotalMinor,long PaidMinor,long RemainingMinor,IReadOnlyList<RecordedPayment> Payments, long ReservedMinor = 0, bool CashEnabled = true, long? ReceivedMinor = null, long CreditMinor = 0, long RefundedMinor = 0, bool RefundsEnabled = false);
public interface IBillPaymentRepository
{
    Task<BillingResult<RecordedPayment>> RecordAsync(BillingScope scope,RecordPaymentRequest request,CancellationToken ct);
    Task<BillingResult<BillPaymentLedger>> LedgerAsync(BillingScope scope,Guid billId,CancellationToken ct);
}
