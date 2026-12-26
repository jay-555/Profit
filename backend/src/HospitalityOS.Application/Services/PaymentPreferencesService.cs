using HospitalityOS.Application.Abstractions.Tenancy;

namespace HospitalityOS.Application.Services;

public sealed class PaymentPreferencesService(IPaymentPreferencesRepository repository)
{
    public Task<PaymentPreferences?> GetAsync(Guid tenantId, CancellationToken cancellationToken = default)
        => repository.GetAsync(tenantId, cancellationToken);

    public Task<PaymentPreferences?> SaveAsync(Guid tenantId, PaymentPreferences preferences, CancellationToken cancellationToken = default)
    {
        if (!preferences.HasEnabledMethod)
            throw new ArgumentException("At least one payment method must be enabled.");
        return repository.SaveAsync(tenantId, preferences, cancellationToken);
    }
}
