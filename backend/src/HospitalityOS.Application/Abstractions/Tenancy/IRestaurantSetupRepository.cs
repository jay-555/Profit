using HospitalityOS.Application.DTOs.Tenants;

namespace HospitalityOS.Application.Abstractions.Tenancy;

public interface IRestaurantSetupRepository
{
    Task<RestaurantSetupDto?> GetAsync(Guid tenantId, CancellationToken cancellationToken = default);

    Task<RestaurantSetupDto?> SaveAsync(
        Guid tenantId,
        string tradingName,
        string city,
        string? phone,
        string outletName,
        string? gstNumber,
        string? fssaiNumber,
        CancellationToken cancellationToken = default);
}
