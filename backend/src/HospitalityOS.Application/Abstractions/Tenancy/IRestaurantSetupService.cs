using HospitalityOS.Application.DTOs.Tenants;

namespace HospitalityOS.Application.Abstractions.Tenancy;

public interface IRestaurantSetupService
{
    Task<RestaurantSetupDto?> GetAsync(Guid tenantId, CancellationToken cancellationToken = default);

    Task<SetupMutationResult> SaveAsync(
        Guid tenantId,
        string tradingName,
        string city,
        string? phone,
        string outletName,
        string? gstNumber,
        string? fssaiNumber,
        CancellationToken cancellationToken = default);
}
