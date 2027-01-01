using HospitalityOS.Application.DTOs.Tenants;

namespace HospitalityOS.Application.Abstractions.Tenancy;

/// <summary>
/// Application use-case service for tenant resolution and member management.
/// </summary>
public interface ITenantMembershipService
{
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

    Task<MemberMutationResult> AddMemberByEmailAsync(
        Guid tenantId,
        string email,
        string role,
        string actorRole,
        Guid actorId,
        CancellationToken cancellationToken = default);

    Task<MemberMutationResult> UpdateMemberAsync(
        Guid tenantId,
        Guid memberId,
        string? role,
        bool? isActive,
        string actorRole,
        Guid actorId,
        CancellationToken cancellationToken = default);

    Task<MemberMutationResult> RemoveMemberAsync(
        Guid tenantId,
        Guid memberId,
        string actorRole,
        Guid actorId,
        CancellationToken cancellationToken = default);
}
