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

    /// <summary>Null when the membership does not exist or is not a restaurant admin's.</summary>
    Task<AdminAccessDto?> GetAdminAccessAsync(Guid membershipId, CancellationToken cancellationToken = default);

    /// <summary>
    /// Switches the given permissions on or off for one admin and records it. False when the membership does not
    /// exist or is not a restaurant admin's.
    /// </summary>
    Task<bool> SetAdminAccessAsync(
        Guid membershipId,
        Guid actorId,
        IReadOnlyDictionary<string, bool> changes,
        string? reason,
        CancellationToken cancellationToken = default);

    Task<bool> SlugExistsAsync(string slug, CancellationToken cancellationToken = default);

    Task<UserProfile?> FindUserProfileByEmailAsync(
        string email,
        CancellationToken cancellationToken = default);

    Task<RestaurantSummaryDto> CreateRestaurantWithOwnerAsync(
        string name,
        string slug,
        Guid ownerUserId,
        Guid actorId,
        string? ownerName = null,
        CancellationToken cancellationToken = default);

    Task<RestaurantSummaryDto?> UpdateRestaurantStatusAsync(
        Guid tenantId,
        bool isActive,
        Guid actorId,
        CancellationToken cancellationToken = default);
}
