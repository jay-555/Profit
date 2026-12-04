namespace HospitalityOS.Domain.Entities;

public sealed class UserProfile
{
    public Guid Id { get; init; }
    public string Email { get; init; } = string.Empty;
    public string? FullName { get; init; }
    public DateTimeOffset CreatedAt { get; init; }
}
