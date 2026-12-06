namespace HospitalityOS.Application.Abstractions.Tenancy;

public sealed record ReceiptPreferences(int PaperWidth, string Footer, bool ShowPayment);

public interface IReceiptPreferencesRepository
{
    Task<ReceiptPreferences?> GetAsync(Guid tenantId, CancellationToken cancellationToken);
    Task<ReceiptPreferences?> SaveAsync(Guid tenantId, ReceiptPreferences preferences, CancellationToken cancellationToken);
}
