namespace HospitalityOS.Application.Abstractions.Tenancy;

public sealed record ReceiptPreferences(
    int PaperWidth,
    string Footer,
    bool ShowPayment,
    bool? ShowGstin = null,
    bool? ShowFssai = null,
    bool? ShowAddress = null,
    bool? ShowPhone = null,
    bool? ShowLegalName = null,
    // Bill layout. Null when the database does not have the bill layout update yet.
    string? Header = null,
    string? HeaderAlign = null,
    string? TextSize = null,
    bool? ShowItemRate = null,
    bool? ShowModifiers = null,
    bool? ShowItemTax = null,
    bool? ShowCustomer = null,
    bool? ShowDeliveryAddress = null,
    bool? ShowWaiter = null);

public interface IReceiptPreferencesRepository
{
    Task<ReceiptPreferences?> GetAsync(Guid tenantId, CancellationToken cancellationToken);
    Task<ReceiptPreferences?> SaveAsync(Guid tenantId, ReceiptPreferences preferences, CancellationToken cancellationToken);
}
