using HospitalityOS.Application.DTOs.Tenants;

namespace HospitalityOS.Application.Abstractions.Tenancy;

public interface IRestaurantSetupService
{
    Task<RestaurantSetupDto?> GetAsync(Guid tenantId, CancellationToken cancellationToken = default);

    Task<SetupMutationResult> SaveAsync(
        Guid tenantId,
        RestaurantSetupInput input,
        CancellationToken cancellationToken = default);
}
