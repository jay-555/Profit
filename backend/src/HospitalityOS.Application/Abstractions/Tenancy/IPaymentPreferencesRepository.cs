namespace HospitalityOS.Application.Abstractions.Tenancy;

/// <summary>Other is null until the other payment and tips update is applied; screens then offer neither.</summary>
public sealed record PaymentPreferences(bool Cash, bool Upi, bool DebitCard, bool CreditCard, bool? Other = null)
{
    public bool HasEnabledMethod => Cash || Upi || DebitCard || CreditCard;
}

public interface IPaymentPreferencesRepository
{
    Task<PaymentPreferences?> GetAsync(Guid tenantId, CancellationToken cancellationToken);
    Task<PaymentPreferences?> SaveAsync(Guid tenantId, PaymentPreferences preferences, CancellationToken cancellationToken);
}
