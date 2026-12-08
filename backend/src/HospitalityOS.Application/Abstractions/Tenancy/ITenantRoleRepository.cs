namespace HospitalityOS.Application.Abstractions.Tenancy;

public sealed record TenantRole(Guid Id, string Key, string Label, bool IsSystem, string[] PermissionKeys, long Revision);

public sealed record MemberPermissionOverride(string PermissionKey, bool Allowed, DateTimeOffset? ExpiresAt, string? Reason);

public sealed record MemberAccess(string[] RolePermissions, string[] EffectivePermissions, IReadOnlyList<MemberPermissionOverride> Overrides);

public sealed class RoleMutationException(int status, string message) : Exception(message)
{
    public int Status { get; } = status;
}

public interface ITenantRoleRepository
{
    Task<IReadOnlyList<TenantRole>> ListAsync(Guid tenantId, CancellationToken ct);
    Task SaveAsync(Guid tenantId, Guid actorId, Guid? id, string key, string label, string[] permissions, long? revision, CancellationToken ct);
    Task DeleteAsync(Guid tenantId, Guid actorId, Guid id, CancellationToken ct);
    Task<MemberAccess> GetMemberAccessAsync(Guid tenantId, Guid memberId, CancellationToken ct);
    Task SetOverrideAsync(Guid tenantId, Guid actorId, Guid memberId, string permission, bool? allowed, DateTimeOffset? expiresAt, string? reason, CancellationToken ct);
}
