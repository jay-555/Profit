using System.ComponentModel.DataAnnotations;
using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Admin;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.DTOs.Admin;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Npgsql;

namespace HospitalityOS.Api.Controllers;

[ApiController]
[Route("api/admin/restaurants")]
[Authorize]
public class AdminRestaurantsController : ControllerBase
{
    private readonly ICurrentUserService _currentUser;
    private readonly IPlatformAdminService _platformAdminService;

    public AdminRestaurantsController(
        ICurrentUserService currentUser,
        IPlatformAdminService platformAdminService)
    {
        _currentUser = currentUser;
        _platformAdminService = platformAdminService;
    }

    public sealed record RegisterRestaurantRequest(
        [Required] string Name,
        [Required] string Slug,
        [Required, EmailAddress] string OwnerEmail,
        string? OwnerName = null,
        string? OwnerPassword = null);

    public sealed record UpdateStatusRequest(bool IsActive);

    /// <summary>Only the permissions that change: true switches one on, false switches it off.</summary>
    public sealed record UpdateAdminAccessRequest(
        [Required] Dictionary<string, bool> Changes,
        [StringLength(500)] string? Reason = null);

    /// <summary>
    /// Checks whether the signed-in user has platform admin access.
    /// </summary>
    [HttpGet("access")]
    [ProducesResponseType(typeof(object), StatusCodes.Status200OK)]
    public async Task<IActionResult> CheckAccess(CancellationToken cancellationToken)
    {
        var isAdmin = _currentUser.UserId is Guid userId &&
                      await _platformAdminService.IsPlatformAdminAsync(userId, cancellationToken);

        return Ok(new { isPlatformAdmin = isAdmin });
    }

    /// <summary>
    /// Lists restaurant admins (owner and admin memberships) across the fleet.
    /// </summary>
    [HttpGet("admins")]
    [Authorize(Policy = PolicyNames.RequirePlatformAdmin)]
    [ProducesResponseType(typeof(IReadOnlyList<RegisteredAdminDto>), StatusCodes.Status200OK)]
    public async Task<IActionResult> ListAdmins(CancellationToken cancellationToken)
    {
        var admins = await _platformAdminService.GetRegisteredAdminsAsync(cancellationToken);
        return Ok(admins);
    }

    /// <summary>
    /// One restaurant admin's current access and the Super Admin's past changes to it.
    /// </summary>
    [HttpGet("admins/{membershipId:guid}/access")]
    [Authorize(Policy = PolicyNames.RequirePlatformAdmin)]
    [ProducesResponseType(typeof(AdminAccessDto), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetAdminAccess(Guid membershipId, CancellationToken cancellationToken)
    {
        var access = await _platformAdminService.GetAdminAccessAsync(membershipId, cancellationToken);
        return access is null ? Problem(statusCode: 404, detail: "Admin not found.") : Ok(access);
    }

    /// <summary>
    /// Switches features on or off for one restaurant admin. It applies from their next request.
    /// </summary>
    [HttpPut("admins/{membershipId:guid}/access")]
    [Authorize(Policy = PolicyNames.RequirePlatformAdmin)]
    [RequiresSecondStep]
    [ProducesResponseType(typeof(AdminAccessDto), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> UpdateAdminAccess(
        Guid membershipId,
        [FromBody] UpdateAdminAccessRequest request,
        CancellationToken cancellationToken)
    {
        if (_currentUser.UserId is not Guid actorId)
        {
            return Unauthorized();
        }

        try
        {
            var result = await _platformAdminService.SetAdminAccessAsync(
                membershipId, actorId, request.Changes, request.Reason, cancellationToken);
            return result.Succeeded
                ? Ok(result.Access)
                : Problem(statusCode: result.StatusCode, detail: result.ErrorMessage);
        }
        catch (PostgresException error) when (error.SqlState is PostgresErrorCodes.UndefinedTable or PostgresErrorCodes.UndefinedFunction)
        {
            return Problem(statusCode: 409, detail: "Run the admin feature access database script first, then try again.");
        }
    }

    /// <summary>
    /// Lists all registered restaurants/clients and their active member counts.
    /// </summary>
    [HttpGet]
    [Authorize(Policy = PolicyNames.RequirePlatformAdmin)]
    [ProducesResponseType(typeof(IReadOnlyList<RestaurantSummaryDto>), StatusCodes.Status200OK)]
    public async Task<IActionResult> ListRestaurants(CancellationToken cancellationToken)
    {
        var restaurants = await _platformAdminService.GetAllRestaurantsAsync(cancellationToken);
        return Ok(restaurants);
    }

    /// <summary>
    /// Registers a new restaurant/client and assigns or creates its initial owner.
    /// </summary>
    [HttpPost]
    [Authorize(Policy = PolicyNames.RequirePlatformAdmin)]
    [ProducesResponseType(typeof(RestaurantSummaryDto), StatusCodes.Status201Created)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status409Conflict)]
    public async Task<IActionResult> RegisterRestaurant(
        [FromBody] RegisterRestaurantRequest request,
        CancellationToken cancellationToken)
    {
        if (_currentUser.UserId is not Guid actorId)
        {
            return Unauthorized();
        }

        var result = await _platformAdminService.RegisterRestaurantAsync(
            request.Name,
            request.Slug,
            request.OwnerEmail,
            actorId,
            request.OwnerPassword,
            request.OwnerName,
            cancellationToken);

        if (!result.Succeeded)
        {
            return Problem(statusCode: result.StatusCode, detail: result.ErrorMessage);
        }

        return StatusCode(StatusCodes.Status201Created, result.Restaurant);
    }

    /// <summary>
    /// Activates or deactivates a restaurant/client.
    /// </summary>
    [HttpPatch("{tenantId:guid}/status")]
    [Authorize(Policy = PolicyNames.RequirePlatformAdmin)]
    [ProducesResponseType(typeof(RestaurantSummaryDto), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> UpdateStatus(
        Guid tenantId,
        [FromBody] UpdateStatusRequest request,
        CancellationToken cancellationToken)
    {
        if (_currentUser.UserId is not Guid actorId)
        {
            return Unauthorized();
        }

        var result = await _platformAdminService.SetRestaurantStatusAsync(
            tenantId,
            request.IsActive,
            actorId,
            cancellationToken);

        if (!result.Succeeded)
        {
            return Problem(statusCode: result.StatusCode, detail: result.ErrorMessage);
        }

        return Ok(result.Restaurant);
    }
}
