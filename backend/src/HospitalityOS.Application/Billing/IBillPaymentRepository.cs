namespace HospitalityOS.Application.Billing;

/// <summary>Note says what an Other payment was; the other methods have none.</summary>
public sealed record RecordPaymentRequest(Guid BillId,Guid OperationId,long ExpectedVersion,PaymentMethod Method,long AmountMinor,long? CashTenderedMinor,long TipMinor=0,string? Note=null)
{
    public const int MaximumNote = 40;
    public bool ValidNote => Method == PaymentMethod.Other
        ? Note is { Length: > 0 and <= MaximumNote } && Note == Note.Trim() && !Note.Any(char.IsControl)
        : Note is null;
}
public sealed record RecordedPayment(Guid Id,Guid BillId,Guid OperationId,PaymentMethod Method,long AmountMinor,long? CashTenderedMinor,long ChangeMinor,long RemainingMinor,long ResultingBillVersion,Guid RecordedBy,DateTimeOffset RecordedAt)
{
    private readonly long _tip;
    /// <summary>For cash, the change the guest left: cash received minus the amount and the change returned. For the rest, what was charged on top.</summary>
    public long TipMinor
    {
        get => Method == PaymentMethod.Cash && CashTenderedMinor is long tender ? tender - AmountMinor - ChangeMinor : _tip;
        init => _tip = value;
    }
    public string? Note { get; init; }
}
public sealed record BillPaymentLedger(Guid BillId,string Currency,string Status,long Version,long TotalMinor,long PaidMinor,long RemainingMinor,IReadOnlyList<RecordedPayment> Payments, long ReservedMinor = 0, bool CashEnabled = true, long? ReceivedMinor = null, long CreditMinor = 0, long RefundedMinor = 0, bool RefundsEnabled = false);
public interface IBillPaymentRepository
{
    Task<BillingResult<RecordedPayment>> RecordAsync(BillingScope scope,RecordPaymentRequest request,CancellationToken ct);
    Task<BillingResult<BillPaymentLedger>> LedgerAsync(BillingScope scope,Guid billId,CancellationToken ct);
}
