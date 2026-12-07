namespace HospitalityOS.Application.DTOs.Tenants;

public sealed record UserTenantDto(
    Guid TenantId,
    string Name,
    string Slug,
    string Role,
    IReadOnlyCollection<string>? Permissions = null);

public sealed record TenantMemberDto(
    Guid MemberId,
    Guid UserId,
    string Email,
    string? FullName,
    string Role,
    bool IsActive,
    DateTimeOffset CreatedAt);

public sealed record MemberMutationResult(
    bool Succeeded,
    int StatusCode,
    string? ErrorMessage = null,
    TenantMemberDto? Member = null);
