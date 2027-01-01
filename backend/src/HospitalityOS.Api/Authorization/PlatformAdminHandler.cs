using HospitalityOS.Application.Abstractions.Admin;
using HospitalityOS.Application.Abstractions.Authentication;
using Microsoft.AspNetCore.Authorization;

namespace HospitalityOS.Api.Authorization;

public sealed class PlatformAdminHandler : AuthorizationHandler<PlatformAdminRequirement>
{
    private readonly ICurrentUserService _currentUser;
    private readonly IPlatformAdminService _platformAdminService;

    public PlatformAdminHandler(
        ICurrentUserService currentUser,
        IPlatformAdminService platformAdminService)
    {
        _currentUser = currentUser;
        _platformAdminService = platformAdminService;
    }

    protected override async Task HandleRequirementAsync(
        AuthorizationHandlerContext context,
        PlatformAdminRequirement requirement)
    {
        if (_currentUser.IsAuthenticated &&
            _currentUser.UserId is Guid userId &&
            await _platformAdminService.IsPlatformAdminAsync(userId))
        {
            context.Succeed(requirement);
        }
    }
}
