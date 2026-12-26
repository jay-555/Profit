using System.Security.Claims;
using HospitalityOS.Application.Abstractions.Authentication;
using Microsoft.AspNetCore.Http;

namespace HospitalityOS.Infrastructure.Authentication;

/// <summary>
/// Reads validated Supabase JWT claims from the current HTTP context.
/// </summary>
public sealed class CurrentUserService : ICurrentUserService
{
    private readonly IHttpContextAccessor _httpContextAccessor;

    public CurrentUserService(IHttpContextAccessor httpContextAccessor)
    {
        _httpContextAccessor = httpContextAccessor;
    }

    private ClaimsPrincipal? Principal => _httpContextAccessor.HttpContext?.User;

    public bool IsAuthenticated => Principal?.Identity?.IsAuthenticated ?? false;

    public Guid? UserId
    {
        get
        {
            var sub = Principal?.FindFirstValue("sub");
            return Guid.TryParse(sub, out var id) ? id : null;
        }
    }

    public string? Email => Principal?.FindFirstValue("email");

    public string? Role => Principal?.FindFirstValue("role");
}
