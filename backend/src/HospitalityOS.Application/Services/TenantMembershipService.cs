using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.DTOs.Tenants;
using HospitalityOS.Domain.Constants;

namespace HospitalityOS.Application.Services;

public sealed class TenantMembershipService : ITenantMembershipService
{
    private readonly ITenantMembershipRepository _repository;

    private static bool IsRoleKey(string key) =>
        System.Text.RegularExpressions.Regex.IsMatch(key, "^[a-z][a-z0-9_]{0,39}$");

    public TenantMembershipService(ITenantMembershipRepository repository)
    {
        _repository = repository;
    }

    public Task<IReadOnlyList<UserTenantDto>> GetUserTenantsAsync(
        Guid userId,
        CancellationToken cancellationToken = default) =>
        _repository.GetUserTenantsAsync(userId, cancellationToken);

    public Task<UserTenantDto?> GetMembershipAsync(
        Guid userId,
        Guid tenantId,
        CancellationToken cancellationToken = default) =>
        _repository.GetMembershipAsync(userId, tenantId, cancellationToken);

    public Task<IReadOnlyList<TenantMemberDto>> GetTenantMembersAsync(
        Guid tenantId,
        CancellationToken cancellationToken = default) =>
        _repository.GetTenantMembersAsync(tenantId, cancellationToken);

    public async Task<MemberMutationResult> AddMemberByEmailAsync(
        Guid tenantId,
        string email,
        string role,
        string actorRole,
        Guid actorId,
        CancellationToken cancellationToken = default)
    {
        var normalizedRole = role.Trim().ToLowerInvariant();
        if (!IsRoleKey(normalizedRole) || !await _repository.RoleExistsAsync(tenantId, normalizedRole, cancellationToken))
        {
            return new MemberMutationResult(false, 400, "Invalid role specified.");
        }

        if (normalizedRole == AppRoles.Owner &&
            !string.Equals(actorRole, AppRoles.Owner, StringComparison.OrdinalIgnoreCase))
        {
            return new MemberMutationResult(false, 403, "Only an owner can assign the owner role.");
        }

        var profile = await _repository.FindUserProfileByEmailAsync(email.Trim(), cancellationToken);
        if (profile is null)
        {
            return new MemberMutationResult(false, 404, "No registered user found with that email.");
        }

        TenantMemberDto? added;
        try { added = await _repository.AddMemberAsync(tenantId, profile, normalizedRole, actorId, actorRole, cancellationToken); }
        catch (RoleMutationException ex) { return new MemberMutationResult(false, ex.Status, ex.Message); }
        catch (MembershipMutationConflictException) { return new MemberMutationResult(false, 409, "Membership changed. Refresh and retry."); }
        if (added is null)
        {
            return new MemberMutationResult(false, 409, "User is already a member of this tenant.");
        }

        return new MemberMutationResult(true, 201, Member: added);
    }

    public async Task<MemberMutationResult> UpdateMemberAsync(
        Guid tenantId,
        Guid memberId,
        string? role,
        bool? isActive,
        string actorRole,
        Guid actorId,
        CancellationToken cancellationToken = default)
    {
        if (role is not null && !IsRoleKey(role.Trim().ToLowerInvariant()))
        {
            return new MemberMutationResult(false, 400, "Invalid role specified.");
        }

        var existing = await _repository.GetMemberByIdAsync(tenantId, memberId, cancellationToken);
        if (existing is null)
        {
            return new MemberMutationResult(false, 404, "Tenant member not found.");
        }

        var targetRole = role?.Trim().ToLowerInvariant() ?? existing.Role;
        var targetActive = isActive ?? existing.IsActive;
        var actorIsOwner = string.Equals(actorRole, AppRoles.Owner, StringComparison.OrdinalIgnoreCase);

        if (isActive.HasValue && !actorIsOwner)
        {
            return new MemberMutationResult(false, 403, "Only an owner can change member activation.");
        }

        if ((existing.Role == AppRoles.Owner || targetRole == AppRoles.Owner) && !actorIsOwner)
        {
            return new MemberMutationResult(false, 403, "Only an owner can modify or assign the owner role.");
        }

        if (existing.Role == AppRoles.Owner &&
            existing.IsActive &&
            (targetRole != AppRoles.Owner || !targetActive))
        {
            var ownerCount = await _repository.CountActiveOwnersAsync(tenantId, cancellationToken);
            if (ownerCount <= 1)
            {
                return new MemberMutationResult(false, 400, "Cannot demote or deactivate the last active owner.");
            }
        }

        try
        {
            await _repository.UpdateMemberAsync(tenantId, memberId, targetRole, targetActive, actorId, actorRole, existing, cancellationToken);
        }
        catch (RoleMutationException ex) { return new MemberMutationResult(false, ex.Status, ex.Message); }
        catch (MembershipMutationConflictException)
        {
            return new MemberMutationResult(false, 409, "Membership changed or mutation would remove the last active owner. Refresh and retry.");
        }

        var updated = existing with { Role = targetRole, IsActive = targetActive };
        return new MemberMutationResult(true, 200, Member: updated);
    }

    public async Task<MemberMutationResult> RemoveMemberAsync(
        Guid tenantId,
        Guid memberId,
        string actorRole,
        Guid actorId,
        CancellationToken cancellationToken = default)
    {
        var existing = await _repository.GetMemberByIdAsync(tenantId, memberId, cancellationToken);
        if (existing is null)
        {
            return new MemberMutationResult(false, 404, "Tenant member not found.");
        }

        var actorIsOwner = string.Equals(actorRole, AppRoles.Owner, StringComparison.OrdinalIgnoreCase);
        if (existing.Role == AppRoles.Owner && !actorIsOwner)
        {
            return new MemberMutationResult(false, 403, "Only an owner can remove another owner.");
        }

        if (existing.Role == AppRoles.Owner && existing.IsActive)
        {
            var ownerCount = await _repository.CountActiveOwnersAsync(tenantId, cancellationToken);
            if (ownerCount <= 1)
            {
                return new MemberMutationResult(false, 400, "Cannot remove the last active owner.");
            }
        }

        try
        {
            await _repository.RemoveMemberAsync(tenantId, memberId, actorId, actorRole, existing, cancellationToken);
        }
        catch (RoleMutationException ex) { return new MemberMutationResult(false, ex.Status, ex.Message); }
        catch (MembershipMutationConflictException)
        {
            return new MemberMutationResult(false, 409, "Membership changed or mutation would remove the last active owner. Refresh and retry.");
        }
        return new MemberMutationResult(true, 204);
    }
}
