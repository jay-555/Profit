namespace HospitalityOS.Application.Billing;

public sealed record SessionSettlementRequest(Guid BillId, long ExpectedBillVersion, Guid OperationId);
public sealed record SessionSettlement(Guid SessionId, Guid BillId, long BillVersion, Guid OperationId,
    Guid SettledBy, DateTimeOffset SettledAt, IReadOnlyList<CoveredOrder> CompletedOrders);

public interface ISessionSettlementRepository
{
    Task<BillingResult<SessionSettlement>> SettleAsync(BillingScope scope, Guid sessionId,
        SessionSettlementRequest input, CancellationToken ct);
}
