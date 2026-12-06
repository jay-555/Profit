namespace HospitalityOS.Application.Abstractions.Tenancy;

public sealed record PaymentPreferences(bool Cash, bool Upi, bool DebitCard, bool CreditCard)
{
    public bool HasEnabledMethod => Cash || Upi || DebitCard || CreditCard;
}

public interface IPaymentPreferencesRepository
{
    Task<PaymentPreferences?> GetAsync(Guid tenantId, CancellationToken cancellationToken);
    Task<PaymentPreferences?> SaveAsync(Guid tenantId, PaymentPreferences preferences, CancellationToken cancellationToken);
}
