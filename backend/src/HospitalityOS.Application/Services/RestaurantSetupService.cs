using System.Text.RegularExpressions;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.DTOs.Tenants;

namespace HospitalityOS.Application.Services;

public sealed partial class RestaurantSetupService : IRestaurantSetupService
{
    private readonly IRestaurantSetupRepository _repository;

    public RestaurantSetupService(IRestaurantSetupRepository repository)
    {
        _repository = repository;
    }

    public Task<RestaurantSetupDto?> GetAsync(Guid tenantId, CancellationToken cancellationToken = default) =>
        _repository.GetAsync(tenantId, cancellationToken);

    public async Task<SetupMutationResult> SaveAsync(
        Guid tenantId,
        string tradingName,
        string city,
        string? phone,
        string outletName,
        string? gstNumber,
        string? fssaiNumber,
        CancellationToken cancellationToken = default)
    {
        var name = tradingName.Trim();
        var trimmedCity = city.Trim();
        var outlet = outletName.Trim();
        var trimmedPhone = string.IsNullOrWhiteSpace(phone) ? null : phone.Trim();
        var gst = NormalizeOptional(gstNumber)?.ToUpperInvariant();
        var fssai = NormalizeOptional(fssaiNumber);

        if (string.IsNullOrWhiteSpace(name))
        {
            return new SetupMutationResult(false, 400, "Trading name is required.");
        }

        if (string.IsNullOrWhiteSpace(trimmedCity))
        {
            return new SetupMutationResult(false, 400, "City is required.");
        }

        if (string.IsNullOrWhiteSpace(outlet))
        {
            return new SetupMutationResult(false, 400, "Outlet name is required.");
        }

        if (trimmedPhone is { Length: > 20 })
        {
            return new SetupMutationResult(false, 400, "Phone must be 20 characters or fewer.");
        }

        if (gst is not null && !GstPattern().IsMatch(gst))
        {
            return new SetupMutationResult(false, 400, "GST number must be a 15-character GSTIN.");
        }

        if (fssai is not null && !FssaiPattern().IsMatch(fssai))
        {
            return new SetupMutationResult(false, 400, "FSSAI number must be 14 digits.");
        }

        var saved = await _repository.SaveAsync(
            tenantId,
            name,
            trimmedCity,
            trimmedPhone,
            outlet,
            gst,
            fssai,
            cancellationToken);

        if (saved is null)
        {
            return new SetupMutationResult(false, 404, "Restaurant not found.");
        }

        return new SetupMutationResult(true, 200, Setup: saved);
    }

    private static string? NormalizeOptional(string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return null;
        }

        return value.Replace(" ", string.Empty, StringComparison.Ordinal).Trim();
    }

    [GeneratedRegex("^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$")]
    private static partial Regex GstPattern();

    [GeneratedRegex("^[0-9]{14}$")]
    private static partial Regex FssaiPattern();
}
