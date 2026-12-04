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
