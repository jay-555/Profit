namespace HospitalityOS.Application.Abstractions.Tenancy;
public sealed record OrderHeader(Guid Id, Guid SessionId, string Status, string Currency, long Version);
public sealed record OrderResult(int StatusCode, OrderHeader? Order=null, string? Error=null);
public interface IOrderRepository
{
    Task<OrderResult> CreateAsync(Guid tenant, Guid outlet, Guid actor, Guid session, Guid order, CancellationToken ct);
    Task<OrderResult> ReadAsync(Guid tenant, Guid outlet, Guid actor, Guid order, CancellationToken ct);
    Task<OrderResult> CancelAsync(Guid tenant, Guid outlet, Guid actor, Guid order, long version, string reason, CancellationToken ct);
}
public static class OrderLifecycle
{
    public static bool CanCancel(string status) => status == "draft";
}
