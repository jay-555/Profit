using System.Globalization;
using System.Text.RegularExpressions;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.DTOs.Tenants;

namespace HospitalityOS.Application.Services;

public sealed partial class RestaurantSetupService : IRestaurantSetupService
{
    public const string DefaultCurrency = "INR";
    public const string DefaultTimezone = "Asia/Kolkata";
    public const string DefaultGstScheme = "regular";
    public const string DefaultTaxMode = "inclusive";

    private readonly IRestaurantSetupRepository _repository;

    public RestaurantSetupService(IRestaurantSetupRepository repository)
    {
        _repository = repository;
    }

    public Task<RestaurantSetupDto?> GetAsync(Guid tenantId, CancellationToken cancellationToken = default) =>
        _repository.GetAsync(tenantId, cancellationToken);

    public async Task<SetupMutationResult> SaveAsync(
        Guid tenantId,
        RestaurantSetupInput input,
        CancellationToken cancellationToken = default)
    {
        var name = input.TradingName?.Trim() ?? string.Empty;
        var city = input.City?.Trim() ?? string.Empty;
        var outlet = input.OutletName?.Trim() ?? string.Empty;
        var legalName = TrimOptional(input.LegalName);
        var pan = CompactOptional(input.Pan)?.ToUpperInvariant();
        var currency = CompactOptional(input.Currency)?.ToUpperInvariant() ?? DefaultCurrency;
        var timezone = TrimOptional(input.Timezone) ?? DefaultTimezone;
        var state = TrimOptional(input.State);
        var pincode = TrimOptional(input.Pincode);
        var address = TrimOptional(input.Address);
        var phone = CompactOptional(input.Phone);
        var gst = CompactOptional(input.GstNumber)?.ToUpperInvariant();
        var fssai = CompactOptional(input.FssaiNumber);
        var scheme = TrimOptional(input.GstScheme)?.ToLowerInvariant() ?? DefaultGstScheme;
        var taxMode = TrimOptional(input.TaxMode)?.ToLowerInvariant() ?? DefaultTaxMode;
        var prefix = CompactOptional(input.InvoicePrefix)?.ToUpperInvariant();
        var open = TrimOptional(input.OpenTime);
        var close = TrimOptional(input.CloseTime);

        if (string.IsNullOrWhiteSpace(name))
        {
            return Invalid("Trading name is required.");
        }

        if (legalName is { Length: > 160 })
        {
            return Invalid("Legal name must be 160 characters or fewer.");
        }

        if (pan is not null && !PanPattern().IsMatch(pan))
        {
            return Invalid("PAN must be 10 characters, like ABCDE1234F.");
        }

        if (!CurrencyPattern().IsMatch(currency))
        {
            return Invalid("Currency must be 3 letters, like INR.");
        }

        if (!TimezonePattern().IsMatch(timezone))
        {
            return Invalid("Enter a timezone, like Asia/Kolkata.");
        }

        if (string.IsNullOrWhiteSpace(city))
        {
            return Invalid("City is required.");
        }

        if (state is { Length: > 80 })
        {
            return Invalid("State must be 80 characters or fewer.");
        }

        if (pincode is { Length: > 10 })
        {
            return Invalid("Pincode must be 10 characters or fewer.");
        }

        if (address is { Length: > 240 })
        {
            return Invalid("Address must be 240 characters or fewer.");
        }

        if (phone is { Length: > 20 })
        {
            return Invalid("Phone must be 20 characters or fewer.");
        }

        if (string.IsNullOrWhiteSpace(outlet))
        {
            return Invalid("Outlet name is required.");
        }

        if (gst is not null && !GstPattern().IsMatch(gst))
        {
            return Invalid("GST number must be a 15-character GSTIN.");
        }

        if (fssai is not null && !FssaiPattern().IsMatch(fssai))
        {
            return Invalid("FSSAI number must be 14 digits.");
        }

        if (scheme is not (DefaultGstScheme or "composition"))
        {
            return Invalid("GST scheme must be regular or composition.");
        }

        if (taxMode is not (DefaultTaxMode or "exclusive"))
        {
            return Invalid("Tax mode must be inclusive or exclusive.");
        }

        if (prefix is not null && !InvoicePrefixPattern().IsMatch(prefix))
        {
            return Invalid("Invoice prefix must be 1 to 4 letters or digits.");
        }

        if ((open is null) != (close is null))
        {
            return Invalid("Enter both an opening time and a closing time.");
        }

        if (open is not null && (!TimePattern().IsMatch(open) || !TimePattern().IsMatch(close!)))
        {
            return Invalid("Opening and closing times must be HH:mm.");
        }

        var closures = new List<OutletClosureDto>();
        var seenDates = new HashSet<string>(StringComparer.Ordinal);
        foreach (var closure in input.Closures ?? Array.Empty<OutletClosureInput>())
        {
            var closedOn = closure.ClosedOn?.Trim() ?? string.Empty;
            if (!DateOnly.TryParseExact(closedOn, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _))
            {
                return Invalid("Closure date must be YYYY-MM-DD.");
            }

            if (!seenDates.Add(closedOn))
            {
                return Invalid("Each closure date can be saved once.");
            }

            var reason = TrimOptional(closure.Reason);
            if (reason is { Length: > 120 })
            {
                return Invalid("Closure reason must be 120 characters or fewer.");
            }

            closures.Add(new OutletClosureDto(closedOn, reason));
        }

        var hours = open is null
            ? Array.Empty<OutletHourWrite>()
            : Enumerable.Range(0, 7)
                .Select(day => new OutletHourWrite(day, open, close!))
                .ToArray();

        var saved = await _repository.SaveAsync(
            tenantId,
            new RestaurantSetupWrite(
                name,
                legalName,
                pan,
                currency,
                timezone,
                city,
                state,
                pincode,
                address,
                phone,
                outlet,
                gst,
                fssai,
                scheme,
                taxMode,
                prefix,
                hours,
                closures),
            cancellationToken);

        if (saved is null)
        {
            return new SetupMutationResult(false, 404, "Restaurant not found.");
        }

        return new SetupMutationResult(true, 200, Setup: saved);
    }

    private static SetupMutationResult Invalid(string message) =>
        new(false, 400, message);

    private static string? TrimOptional(string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return null;
        }

        return value.Trim();
    }

    private static string? CompactOptional(string? value)
    {
        var trimmed = TrimOptional(value);
        return trimmed?.Replace(" ", string.Empty, StringComparison.Ordinal);
    }

    [GeneratedRegex("^[A-Z]{5}[0-9]{4}[A-Z]$")]
    private static partial Regex PanPattern();

    [GeneratedRegex("^[A-Z]{3}$")]
    private static partial Regex CurrencyPattern();

    [GeneratedRegex("^[A-Za-z][A-Za-z0-9_+\\-]{0,31}(?:/[A-Za-z0-9_+\\-]{1,32}){0,2}$")]
    private static partial Regex TimezonePattern();

    [GeneratedRegex("^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$")]
    private static partial Regex GstPattern();

    [GeneratedRegex("^[0-9]{14}$")]
    private static partial Regex FssaiPattern();

    [GeneratedRegex("^[A-Z0-9]{1,4}$")]
    private static partial Regex InvoicePrefixPattern();

    [GeneratedRegex("^([01][0-9]|2[0-3]):[0-5][0-9]$")]
    private static partial Regex TimePattern();
}
