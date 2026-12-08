using HospitalityOS.Application.DTOs.Tenants;
using HospitalityOS.Domain.Entities;

namespace HospitalityOS.Application.Abstractions.Tenancy;

/// <summary>
/// Persistence abstraction for tenant and membership queries/mutations.
/// Implemented in HospitalityOS.Infrastructure.
/// </summary>
public interface ITenantMembershipRepository
{
    Task<bool> RoleExistsAsync(Guid tenantId, string role, CancellationToken cancellationToken = default);

    Task<IReadOnlyList<UserTenantDto>> GetUserTenantsAsync(
        Guid userId,
        CancellationToken cancellationToken = default);

    Task<UserTenantDto?> GetMembershipAsync(
        Guid userId,
        Guid tenantId,
        CancellationToken cancellationToken = default);

    Task<IReadOnlyList<TenantMemberDto>> GetTenantMembersAsync(
        Guid tenantId,
        CancellationToken cancellationToken = default);

    Task<UserProfile?> FindUserProfileByEmailAsync(
        string email,
        CancellationToken cancellationToken = default);

    Task<TenantMemberDto?> AddMemberAsync(
        Guid tenantId,
        UserProfile userProfile,
        string role, Guid actorId, string actorRole,
        CancellationToken cancellationToken = default);

    Task<TenantMemberDto?> GetMemberByIdAsync(
        Guid tenantId,
        Guid memberId,
        CancellationToken cancellationToken = default);

    Task<int> CountActiveOwnersAsync(
        Guid tenantId,
        CancellationToken cancellationToken = default);

    Task UpdateMemberAsync(
        Guid tenantId,
        Guid memberId,
        string role,
        bool isActive, Guid actorId, string actorRole, TenantMemberDto expected,
        CancellationToken cancellationToken = default);

    Task RemoveMemberAsync(
        Guid tenantId,
        Guid memberId, Guid actorId, string actorRole, TenantMemberDto expected,
        CancellationToken cancellationToken = default);
}
