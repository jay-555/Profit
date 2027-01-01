namespace HospitalityOS.Application.DTOs.Tenants;

public sealed record OutletClosureDto(string ClosedOn, string? Reason);

public sealed record OutletHourWrite(int DayOfWeek, string OpenTime, string CloseTime);

public sealed record OutletClosureInput(string? ClosedOn, string? Reason);

public sealed record RestaurantSetupInput(
    string? TradingName,
    string? LegalName,
    string? Pan,
    string? Currency,
    string? Timezone,
    string? City,
    string? State,
    string? Pincode,
    string? Address,
    string? Phone,
    string? OutletName,
    string? GstNumber,
    string? FssaiNumber,
    string? GstScheme,
    string? TaxMode,
    string? InvoicePrefix,
    string? OpenTime,
    string? CloseTime,
    IReadOnlyList<OutletClosureInput>? Closures);

public sealed record RestaurantSetupWrite(
    string TradingName,
    string? LegalName,
    string? Pan,
    string Currency,
    string Timezone,
    string City,
    string? State,
    string? Pincode,
    string? Address,
    string? Phone,
    string OutletName,
    string? GstNumber,
    string? FssaiNumber,
    string GstScheme,
    string TaxMode,
    string? InvoicePrefix,
    IReadOnlyList<OutletHourWrite> Hours,
    IReadOnlyList<OutletClosureDto> Closures);

public sealed record RestaurantSetupDto(
    string TradingName,
    string? LegalName,
    string? Pan,
    string Currency,
    string Timezone,
    string City,
    string? State,
    string? Pincode,
    string? Address,
    string? Phone,
    string OutletName,
    string? GstNumber,
    string? FssaiNumber,
    string GstScheme,
    string TaxMode,
    string? InvoicePrefix,
    string? OpenTime,
    string? CloseTime,
    IReadOnlyList<OutletClosureDto> Closures,
    bool IsComplete,
    DateTimeOffset? SetupCompletedAt);

public sealed record SetupMutationResult(
    bool Succeeded,
    int StatusCode,
    string? ErrorMessage = null,
    RestaurantSetupDto? Setup = null);
