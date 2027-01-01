using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.DTOs.Tenants;
using HospitalityOS.Domain.Authorization;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace HospitalityOS.Api.Controllers;

[ApiController]
[Route("api/[controller]")]
[Authorize]
public class TenantsController : ControllerBase
{
    private readonly ICurrentUserService _currentUser;
    private readonly ITenantContext _tenantContext;
    private readonly ITenantMembershipService _membershipService;

    public TenantsController(
        ICurrentUserService currentUser,
        ITenantContext tenantContext,
        ITenantMembershipService membershipService)
    {
        _currentUser = currentUser;
        _tenantContext = tenantContext;
        _membershipService = membershipService;
    }

    /// <summary>
    /// Lists all active tenants the authenticated user belongs to.
    /// </summary>
    [HttpGet]
    [ProducesResponseType(typeof(IReadOnlyList<UserTenantDto>), StatusCodes.Status200OK)]
    public async Task<IActionResult> GetMyTenants(CancellationToken cancellationToken)
    {
        if (_currentUser.UserId is not Guid userId)
        {
            return Unauthorized();
        }

        var tenants = await _membershipService.GetUserTenantsAsync(userId, cancellationToken);
        return Ok(tenants);
    }

    /// <summary>
    /// Returns the resolved tenant context and granted permissions for the current request.
    /// </summary>
    [HttpGet("current")]
    [Authorize(Policy = PolicyNames.RequireTenant)]
    [ProducesResponseType(typeof(object), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status403Forbidden)]
    public IActionResult GetCurrentTenant()
    {
        return Ok(new
        {
            tenantId = _tenantContext.TenantId,
            name = _tenantContext.TenantName,
            slug = _tenantContext.TenantSlug,
            role = _tenantContext.MembershipRole,
            permissions = _tenantContext.EffectivePermissions ?? RolePermissions.GetPermissionsForRole(_tenantContext.MembershipRole)
        });
    }
}
