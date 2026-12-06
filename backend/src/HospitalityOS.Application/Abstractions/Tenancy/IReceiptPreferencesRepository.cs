namespace HospitalityOS.Application.Abstractions.Tenancy;

public sealed record ReceiptPreferences(
    int PaperWidth,
    string Footer,
    bool ShowPayment,
    bool? ShowGstin = null,
    bool? ShowFssai = null,
    bool? ShowAddress = null,
    bool? ShowPhone = null,
    bool? ShowLegalName = null);

public interface IReceiptPreferencesRepository
{
    Task<ReceiptPreferences?> GetAsync(Guid tenantId, CancellationToken cancellationToken);
    Task<ReceiptPreferences?> SaveAsync(Guid tenantId, ReceiptPreferences preferences, CancellationToken cancellationToken);
}
