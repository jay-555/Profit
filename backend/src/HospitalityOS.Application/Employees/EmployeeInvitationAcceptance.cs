namespace HospitalityOS.Application.Employees;

public sealed record EmployeeInvitationReview(Guid Id, string Restaurant, string Role, string State, long Version, DateTime ExpiresAt, bool PasswordSetupRequired);
public sealed record EmployeeInvitationAccepted(Guid TenantId, Guid MemberId);
public interface IEmployeeInvitationAcceptanceRepository
{
    Task<EmployeeInvitationReview> ReviewAsync(Guid invitationId, Guid userId, CancellationToken ct);
    Task<EmployeeInvitationAccepted> AcceptAsync(Guid invitationId, Guid userId, long version, CancellationToken ct);
}
