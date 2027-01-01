using HospitalityOS.Application.Billing;
using HospitalityOS.Infrastructure.Persistence;

namespace HospitalityOS.Api.Controllers;

public interface IPaymentGateway
{
    string Provider { get; }
    Task<bool> ConnectedAsync(Guid tenant, CancellationToken ct);
    Task<object?> OpenAsync(PaymentAttempt item, BillingScope scope, bool create, CancellationToken ct, string? phone = null);
    bool ValidReturn(PaymentAttempt item, CheckoutReturn input);
    Task<bool> ReconcileAsync(BillingScope scope, PaymentAttempt item, CancellationToken ct);
    Task<RefundResult> RefundAsync(GatewayRefund refund, CancellationToken ct);
}

public sealed record GatewayRefund(Guid Id, Guid Tenant, Guid Connection, string Order, string Payment, long Amount);
public sealed record RefundResult(string State, string? Reference);

public sealed class PaymentGateways(IEnumerable<IPaymentGateway> providers)
{
    private readonly Dictionary<string,IPaymentGateway> gateways = providers.ToDictionary(x => x.Provider);

    // An existing attempt always keeps its original provider, even after an outlet setting changes.
    public IPaymentGateway For(string provider) => gateways.TryGetValue(provider, out var selected)
        ? selected : throw new InvalidOperationException("Unknown payment gateway.");
}
