namespace HospitalityOS.Application.Billing;

public sealed record SessionSettlementRequest(Guid BillId, long ExpectedBillVersion, Guid OperationId);
public sealed record SessionSettlement(Guid SessionId, Guid BillId, long BillVersion, Guid OperationId,
    Guid SettledBy, DateTimeOffset SettledAt, IReadOnlyList<CoveredOrder> CompletedOrders);

/// <summary>
/// Cash for the rest of a table bill and the settle, in one request. PaymentOperationId is the same id as a plain cash
/// payment attempt, so an attempt started either way finishes here without collecting twice.
/// </summary>
public sealed record SessionCashSettleRequest(Guid BillId, long ExpectedBillVersion, Guid PaymentOperationId,
    long AmountMinor, long CashTenderedMinor, Guid SettleOperationId);
public sealed record SessionCashSettlement(RecordedPayment Payment, SessionSettlement Settlement);

public interface ISessionSettlementRepository
{
    /// <summary>Records the cash and settles in one transaction: either both happen or neither does.</summary>
    Task<BillingResult<SessionCashSettlement>> SettleCashAsync(BillingScope scope, Guid sessionId,
        SessionCashSettleRequest input, CancellationToken ct)
        => Task.FromResult(new BillingResult<SessionCashSettlement>(BillingOutcome.Unavailable));
    Task<BillingResult<SessionSettlement>> SettleAsync(BillingScope scope, Guid sessionId,
        SessionSettlementRequest input, CancellationToken ct);
}
