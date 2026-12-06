namespace HospitalityOS.Application.Abstractions.Tenancy;
public interface IStaffOutletAssignments
{
    Task<Guid[]> AccessibleIdsAsync(Guid tenantId, Guid userId, CancellationToken ct);
    Task<Guid[]?> GetAsync(Guid tenantId, Guid memberId, CancellationToken ct);
    Task<bool> ReplaceAsync(Guid tenantId, Guid actorId, Guid memberId, Guid[] outletIds, CancellationToken ct);
}
