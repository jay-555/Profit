namespace HospitalityOS.Application.Abstractions.Authentication;

/// <summary>
/// Exposes the authenticated user's identity extracted from the validated JWT.
/// </summary>
public interface ICurrentUserService
{
    bool IsAuthenticated { get; }
    Guid? UserId { get; }
    string? Email { get; }
    string? Role { get; }
}
