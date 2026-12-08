using System.ComponentModel.DataAnnotations;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.DTOs.Tenants;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Authorization;

namespace HospitalityOS.Api.Controllers;

[ApiController]
[Authorize(Policy = PolicyNames.RequireTenant)]
[Route("api/tenants/current/members")]
public class TenantMembersController : ControllerBase
{
    private readonly ICurrentUserService _actor;
    private readonly ITenantRoleRepository _roles;
    private readonly ITenantContext _tenantContext;
    private readonly ITenantMembershipService _membershipService;

    public TenantMembersController(
        ITenantContext tenantContext,
        ITenantMembershipService membershipService, ICurrentUserService actor, ITenantRoleRepository roles)
    {
        _actor = actor;
        _roles = roles;
        _tenantContext = tenantContext;
        _membershipService = membershipService;
    }

    public sealed record AddMemberRequest(
        [Required, EmailAddress] string Email,
        [Required] string Role);

    public sealed record UpdateMemberRequest(
        string? Role,
        bool? IsActive);

    [HttpGet]
    [RequirePermission(Permissions.MembersRead)]
    [ProducesResponseType(typeof(IReadOnlyList<TenantMemberDto>), StatusCodes.Status200OK)]
    public async Task<IActionResult> ListMembers(CancellationToken cancellationToken)
    {
        var members = await _membershipService.GetTenantMembersAsync(
            _tenantContext.TenantId!.Value,
            cancellationToken);

        return Ok(members);
    }

    [HttpGet("assignable-roles")]
    [RequirePermission(Permissions.MembersManage)]
    public async Task<IActionResult> ListAssignableRoles(CancellationToken ct)
    {
        var grants = _tenantContext.EffectivePermissions ?? Array.Empty<string>();
        var roles = await _roles.ListAsync(_tenantContext.TenantId!.Value, ct);
        return Ok(roles.Where(role => (role.Key != AppRoles.Owner || _tenantContext.MembershipRole == AppRoles.Owner)
            && role.PermissionKeys.All(grants.Contains)).Select(role => new { id = role.Key, role.Label }));
    }

    [HttpPost]
    [RequirePermission(Permissions.MembersManage)]
    [ProducesResponseType(typeof(TenantMemberDto), StatusCodes.Status201Created)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    public async Task<IActionResult> AddMember(
        [FromBody] AddMemberRequest request,
        CancellationToken cancellationToken)
    {
        if (!_actor.IsAuthenticated || _actor.UserId is not Guid actorId) return Unauthorized();
        var result = await _membershipService.AddMemberByEmailAsync(
            _tenantContext.TenantId!.Value,
            request.Email,
            request.Role,
            _tenantContext.MembershipRole!,
            actorId,
            cancellationToken);

        if (!result.Succeeded)
        {
            return Problem(statusCode: result.StatusCode, detail: result.ErrorMessage);
        }

        return StatusCode(StatusCodes.Status201Created, result.Member);
    }

    [HttpPatch("{memberId:guid}")]
    [RequirePermission(Permissions.MembersManage)]
    [ProducesResponseType(typeof(TenantMemberDto), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> UpdateMember(
        Guid memberId,
        [FromBody] UpdateMemberRequest request,
        CancellationToken cancellationToken)
    {
        if (!_actor.IsAuthenticated || _actor.UserId is not Guid actorId) return Unauthorized();
        var result = await _membershipService.UpdateMemberAsync(
            _tenantContext.TenantId!.Value,
            memberId,
            request.Role,
            request.IsActive,
            _tenantContext.MembershipRole!,
            actorId,
            cancellationToken);

        if (!result.Succeeded)
        {
            return Problem(statusCode: result.StatusCode, detail: result.ErrorMessage);
        }

        return Ok(result.Member);
    }

    [HttpDelete("{memberId:guid}")]
    [RequirePermission(Permissions.MembersManage)]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status403Forbidden)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> RemoveMember(
        Guid memberId,
        CancellationToken cancellationToken)
    {
        if (!_actor.IsAuthenticated || _actor.UserId is not Guid actorId) return Unauthorized();
        var result = await _membershipService.RemoveMemberAsync(
            _tenantContext.TenantId!.Value,
            memberId,
            _tenantContext.MembershipRole!,
            actorId,
            cancellationToken);

        if (!result.Succeeded)
        {
            return Problem(statusCode: result.StatusCode, detail: result.ErrorMessage);
        }

        return NoContent();
    }
}
