namespace HospitalityOS.Application.Billing;

public sealed record SessionSettlementRequest(Guid BillId, long ExpectedBillVersion, Guid OperationId);
public sealed record SessionSettlement(Guid SessionId, Guid BillId, long BillVersion, Guid OperationId,
    Guid SettledBy, DateTimeOffset SettledAt, IReadOnlyList<CoveredOrder> CompletedOrders);

/// <summary>
/// Cash for the rest of a table bill and the settle, in one request. PaymentOperationId is the same id as a plain cash
/// payment attempt, so an attempt started either way finishes here without collecting twice.
/// TipMinor is change the guest left as a tip (cash received must cover amount + tip).
/// DueMinor is the part of the bill left owing by the table's customer. With no cash (AmountMinor 0) the due is recorded
/// under PaymentOperationId; with cash too it needs its own DueOperationId. Cash + due must clear the bill.
/// </summary>
public sealed record SessionCashSettleRequest(Guid BillId, long ExpectedBillVersion, Guid PaymentOperationId,
    long AmountMinor, long CashTenderedMinor, Guid SettleOperationId, long TipMinor = 0, long DueMinor = 0, Guid? DueOperationId = null)
{
    public bool Valid
    {
        get
        {
            const long max = BillingCalculator.MaximumMinor;
            if (BillId == Guid.Empty || PaymentOperationId == Guid.Empty || SettleOperationId == Guid.Empty
                || PaymentOperationId == SettleOperationId || ExpectedBillVersion < 0
                || AmountMinor is < 0 or > max || DueMinor is < 0 or > max || TipMinor is < 0 or > max
                || AmountMinor + DueMinor <= 0 || CashTenderedMinor is < 0 or > max) return false;
            if (AmountMinor == 0 && (CashTenderedMinor != 0 || TipMinor != 0)) return false;
            if (AmountMinor > 0 && CashTenderedMinor < AmountMinor + TipMinor) return false;
            if (AmountMinor > 0 && DueMinor > 0)
                return DueOperationId is Guid due && due != Guid.Empty && due != PaymentOperationId && due != SettleOperationId;
            return DueOperationId is null;
        }
    }
}
/// <summary>Payment is the cash (or, when all of it is due, the due); Due is the due part when there was cash too.</summary>
public sealed record SessionCashSettlement(RecordedPayment Payment, SessionSettlement Settlement, RecordedPayment? Due = null);

public interface ISessionSettlementRepository
{
    /// <summary>Records the cash and settles in one transaction: either both happen or neither does.</summary>
    Task<BillingResult<SessionCashSettlement>> SettleCashAsync(BillingScope scope, Guid sessionId,
        SessionCashSettleRequest input, CancellationToken ct)
        => Task.FromResult(new BillingResult<SessionCashSettlement>(BillingOutcome.Unavailable));
    Task<BillingResult<SessionSettlement>> SettleAsync(BillingScope scope, Guid sessionId,
        SessionSettlementRequest input, CancellationToken ct);
}
