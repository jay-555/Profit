namespace HospitalityOS.Application.Employees;

public sealed record EmployeeAuditEvent(long Id,string Action,DateTime CreatedAt);
public interface IEmployeeInvitationLifecycleRepository
{
    Task<EmployeeInvitation> ChangeInvitationAsync(Guid tenant,Guid actor,Guid id,long version,string action,CancellationToken ct);
    Task<IReadOnlyList<EmployeeAuditEvent>> InvitationHistoryAsync(Guid tenant,Guid actor,Guid id,CancellationToken ct);
}
