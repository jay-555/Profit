using System.Text.RegularExpressions;
namespace HospitalityOS.Application.Employees;

public sealed record EmployeeDetails(string? FullName,string? MobileNumber,DateTime? UpdatedAt);
public sealed record UpdateEmployeeDetails(string? FullName,string? MobileNumber,DateTime? ExpectedUpdatedAt)
{
    public UpdateEmployeeDetails Normalize()
    {
        var name=string.IsNullOrWhiteSpace(FullName)?null:FullName.Trim();
        var mobile=string.IsNullOrWhiteSpace(MobileNumber)?null:MobileNumber.Trim();
        if(name?.Length>120||(mobile is not null&&!Regex.IsMatch(mobile,@"^\+[1-9][0-9]{6,14}$")))
            throw new EmployeeInvitationException(400,"Enter a valid name and international mobile number.");
        return new(name,mobile,ExpectedUpdatedAt);
    }
}
public interface IEmployeeDetailsRepository
{
    Task<IReadOnlyList<EmployeeAuditEvent>> MemberHistoryAsync(Guid tenant,Guid actor,Guid member,CancellationToken ct);
    Task<EmployeeDetails> GetDetailsAsync(Guid tenant,Guid actor,Guid member,CancellationToken ct);
    Task<EmployeeDetails> UpdateDetailsAsync(Guid tenant,Guid actor,Guid member,UpdateEmployeeDetails input,CancellationToken ct);
}
