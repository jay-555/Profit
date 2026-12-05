using HospitalityOS.Application.DTOs.Tenants;

namespace HospitalityOS.Application.Abstractions.Tenancy;

public interface IRestaurantSetupRepository
{
    Task<RestaurantSetupDto?> GetAsync(Guid tenantId, CancellationToken cancellationToken = default);

    Task<RestaurantSetupDto?> SaveAsync(
        Guid tenantId,
        RestaurantSetupWrite write,
        CancellationToken cancellationToken = default);
}
