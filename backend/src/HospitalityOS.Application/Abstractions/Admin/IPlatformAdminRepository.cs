using HospitalityOS.Application.DTOs.Admin;
using HospitalityOS.Domain.Entities;

namespace HospitalityOS.Application.Abstractions.Admin;

public interface IPlatformAdminRepository
{
    Task<bool> IsPlatformAdminAsync(Guid userId, CancellationToken cancellationToken = default);

    Task<IReadOnlyList<RestaurantSummaryDto>> GetAllRestaurantsAsync(
        CancellationToken cancellationToken = default);

    Task<IReadOnlyList<RegisteredAdminDto>> GetRegisteredAdminsAsync(
        CancellationToken cancellationToken = default);

    Task<bool> SlugExistsAsync(string slug, CancellationToken cancellationToken = default);

    Task<UserProfile?> FindUserProfileByEmailAsync(
        string email,
        CancellationToken cancellationToken = default);

    Task<RestaurantSummaryDto> CreateRestaurantWithOwnerAsync(
        string name,
        string slug,
        Guid ownerUserId,
        string? ownerName = null,
        CancellationToken cancellationToken = default);

    Task<RestaurantSummaryDto?> UpdateRestaurantStatusAsync(
        Guid tenantId,
        bool isActive,
        CancellationToken cancellationToken = default);
}
