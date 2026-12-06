namespace HospitalityOS.Application.Abstractions.Tenancy;
public interface IStaffOutletAssignments
{
    Task<Guid[]?> GetAsync(Guid tenantId, Guid memberId, CancellationToken ct);
    Task<bool> ReplaceAsync(Guid tenantId, Guid memberId, Guid[] outletIds, CancellationToken ct);
}
