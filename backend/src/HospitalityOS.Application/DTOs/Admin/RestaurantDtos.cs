namespace HospitalityOS.Application.DTOs.Admin;

public sealed record RestaurantSummaryDto(
    Guid TenantId,
    string Name,
    string Slug,
    bool IsActive,
    int ActiveMemberCount,
    DateTimeOffset CreatedAt);

public sealed record RestaurantMutationResult(
    bool Succeeded,
    int StatusCode,
    string? ErrorMessage = null,
    RestaurantSummaryDto? Restaurant = null);

public sealed record RegisteredAdminDto(
    Guid MembershipId,
    Guid UserId,
    string Name,
    string Email,
    string Role,
    bool IsActive,
    Guid TenantId,
    string TenantName,
    string TenantSlug,
    DateTimeOffset CreatedAt,
    IReadOnlyList<string>? Permissions = null);
