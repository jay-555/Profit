using HospitalityOS.Application.DTOs.Admin;

namespace HospitalityOS.Application.Abstractions.Admin;

public interface IPlatformAdminService
{
    Task<bool> IsPlatformAdminAsync(Guid userId, CancellationToken cancellationToken = default);

    Task<IReadOnlyList<RestaurantSummaryDto>> GetAllRestaurantsAsync(
        CancellationToken cancellationToken = default);

    Task<IReadOnlyList<RegisteredAdminDto>> GetRegisteredAdminsAsync(
        CancellationToken cancellationToken = default);

    Task<AdminAccessDto?> GetAdminAccessAsync(Guid membershipId, CancellationToken cancellationToken = default);

    Task<AdminAccessResult> SetAdminAccessAsync(
        Guid membershipId,
        Guid actorId,
        IReadOnlyDictionary<string, bool> changes,
        string? reason,
        CancellationToken cancellationToken = default);

    Task<RestaurantMutationResult> RegisterRestaurantAsync(
        string name,
        string slug,
        string ownerEmail,
        Guid actorId,
        string? ownerPassword = null,
        string? ownerName = null,
        CancellationToken cancellationToken = default);

    Task<RestaurantMutationResult> SetRestaurantStatusAsync(
        Guid tenantId,
        bool isActive,
        Guid actorId,
        CancellationToken cancellationToken = default);
}
