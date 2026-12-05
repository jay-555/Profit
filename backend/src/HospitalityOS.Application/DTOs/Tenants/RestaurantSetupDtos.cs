namespace HospitalityOS.Application.DTOs.Tenants;

public sealed record RestaurantSetupDto(
    string TradingName,
    string City,
    string? Phone,
    string OutletName,
    string? GstNumber,
    string? FssaiNumber,
    bool IsComplete,
    DateTimeOffset? SetupCompletedAt);

public sealed record SetupMutationResult(
    bool Succeeded,
    int StatusCode,
    string? ErrorMessage = null,
    RestaurantSetupDto? Setup = null);
