using System.Net.Mail;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace HospitalityOS.Application.Employees;

public sealed record CreateEmployeeInvitation(string? FullName, string Email, string? MobileNumber, Guid RoleId, Guid[] OutletIds, Guid OperationId);
public sealed record InvitationIntent(string? FullName, string Email, string? MobileNumber, Guid RoleId, Guid[] OutletIds, Guid OperationId, byte[] Fingerprint);
public sealed record EmployeeInvitation(Guid Id, string Email, string? FullName, string Role, string State, string DeliveryState, long Version, DateTime ExpiresAt);
public sealed class EmployeeInvitationException(int status, string message) : Exception(message)
{
    public int Status { get; } = status;
}
public interface IEmployeeInvitationRepository
{
    Task<EmployeeInvitation> CreateAsync(Guid tenantId, Guid actorId, InvitationIntent intent, CancellationToken ct);
    Task<IReadOnlyList<EmployeeInvitation>> ListAsync(Guid tenantId, Guid actorId, int offset, int limit, CancellationToken ct);
}
public sealed class EmployeeInvitationService(IEmployeeInvitationRepository repository)
{
    public static InvitationIntent Normalize(CreateEmployeeInvitation input)
    {
        var email = (input.Email ?? "").Trim().ToLowerInvariant();
        var name = string.IsNullOrWhiteSpace(input.FullName) ? null : input.FullName.Trim();
        var mobile = string.IsNullOrWhiteSpace(input.MobileNumber) ? null : input.MobileNumber.Trim();
        if (email.Length > 254 || !MailAddress.TryCreate(email, out var address) || address.Address != email ||
            name?.Length > 120 || (mobile is not null && !Regex.IsMatch(mobile, @"^\+[1-9][0-9]{6,14}$")) ||
            input.RoleId == Guid.Empty || input.OperationId == Guid.Empty || input.OutletIds is null ||
            input.OutletIds.Length > 200 || input.OutletIds.Contains(Guid.Empty) ||
            input.OutletIds.Distinct().Count() != input.OutletIds.Length)
            throw new EmployeeInvitationException(400, "Enter valid employee details, role, outlet selection and operation ID.");
        var outlets = input.OutletIds.Order().ToArray();
        var fingerprint = SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new { name, email, mobile, input.RoleId, outlets }));
        return new(name, email, mobile, input.RoleId, outlets, input.OperationId, fingerprint);
    }
    public Task<EmployeeInvitation> CreateAsync(Guid tenantId, Guid actorId, CreateEmployeeInvitation input, CancellationToken ct)
        => repository.CreateAsync(tenantId, actorId, Normalize(input), ct);
    public Task<IReadOnlyList<EmployeeInvitation>> ListAsync(Guid tenantId, Guid actorId, int offset, int limit, CancellationToken ct)
    {
        if (offset < 0 || limit < 1 || limit > 100) throw new EmployeeInvitationException(400, "Invalid page.");
        return repository.ListAsync(tenantId, actorId, offset, limit, ct);
    }
}
