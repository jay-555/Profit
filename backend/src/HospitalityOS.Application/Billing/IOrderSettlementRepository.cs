namespace HospitalityOS.Application.Billing;
public sealed record OrderSettlement(Guid OrderId,Guid BillId,long OrderVersion,string Status);
public interface IOrderSettlementRepository
{
    Task<BillingResult<OrderSettlement>> CompleteAsync(BillingScope scope,Guid orderId,long expectedVersion,CancellationToken ct);
}
