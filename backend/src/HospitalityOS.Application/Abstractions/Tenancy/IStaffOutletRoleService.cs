namespace HospitalityOS.Application.Abstractions.Tenancy;

public sealed record OutletRoleAssignmentDto(Guid OutletId, string? RoleKey, string? RoleLabel = null);

public sealed record OutletScopedAccess(string RoleKey, IReadOnlyCollection<string> Permissions);

public interface IStaffOutletRoleService
{
    /// <summary>Reads current grants only for an active tenant, active staff member and active assigned outlet.
    /// Returns null when any of those checks fails. Callers rely on this check for outlet authorization.</summary>
    Task<OutletScopedAccess?> GetOutletScopedAccessAsync(
        Guid tenantId,
        Guid userId,
        Guid outletId,
        CancellationToken ct = default);

    Task<IReadOnlyList<OutletRoleAssignmentDto>?> GetMemberOutletAssignmentsAsync(
        Guid tenantId,
        Guid memberId,
        CancellationToken ct = default);

    Task<bool> ReplaceMemberOutletAssignmentsAsync(
        Guid tenantId,
        Guid actorId,
        Guid memberId,
        IReadOnlyList<OutletRoleAssignmentDto> assignments,
        CancellationToken ct = default);
}
