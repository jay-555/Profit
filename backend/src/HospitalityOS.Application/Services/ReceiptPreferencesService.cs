using HospitalityOS.Application.Abstractions.Tenancy;

namespace HospitalityOS.Application.Services;

public sealed class ReceiptPreferencesService(IReceiptPreferencesRepository repository)
{
    public Task<ReceiptPreferences?> GetAsync(Guid tenantId, CancellationToken ct) => repository.GetAsync(tenantId, ct);

    public Task<ReceiptPreferences?> SaveAsync(Guid tenantId, ReceiptPreferences preferences, CancellationToken ct)
    {
        if (preferences.PaperWidth is not (58 or 80) || preferences.Footer is null || preferences.Footer.Length > 200 || preferences.Footer.Any(char.IsControl))
            throw new ArgumentException("Choose 58 or 80 mm and a single-line footer of at most 200 characters.");
        if (preferences.Header is { } header && (header.Length > 200 || header.Any(char.IsControl)))
            throw new ArgumentException("Use a single-line header of at most 200 characters.");
        if (preferences.HeaderAlign is not (null or "center" or "left") || preferences.TextSize is not (null or "small" or "normal" or "large"))
            throw new ArgumentException("Choose a listed header position and text size.");
        return repository.SaveAsync(tenantId, preferences with { Footer = preferences.Footer.Trim(), Header = preferences.Header?.Trim() }, ct);
    }
}
