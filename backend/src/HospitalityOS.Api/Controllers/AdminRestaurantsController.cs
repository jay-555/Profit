using System.ComponentModel.DataAnnotations;
using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Admin;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.DTOs.Admin;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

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
        var result = await _platformAdminService.RegisterRestaurantAsync(
            request.Name,
            request.Slug,
            request.OwnerEmail,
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
        var result = await _platformAdminService.SetRestaurantStatusAsync(
            tenantId,
            request.IsActive,
            cancellationToken);

        if (!result.Succeeded)
        {
            return Problem(statusCode: result.StatusCode, detail: result.ErrorMessage);
        }

        return Ok(result.Restaurant);
    }
}
