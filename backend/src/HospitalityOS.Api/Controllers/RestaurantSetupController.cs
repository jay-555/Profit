using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.DTOs.Tenants;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace HospitalityOS.Api.Controllers;

[ApiController]
[Route("api/tenants/current/setup")]
public sealed class RestaurantSetupController : ControllerBase
{
    private readonly IRestaurantSetupService _setupService;
    private readonly ITenantContext _tenantContext;

    public RestaurantSetupController(IRestaurantSetupService setupService, ITenantContext tenantContext)
    {
        _setupService = setupService;
        _tenantContext = tenantContext;
    }

    [HttpGet]
    [Authorize(Policy = PolicyNames.RequireTenant)]
    [ProducesResponseType(typeof(RestaurantSetupDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> Get(CancellationToken cancellationToken)
    {
        var setup = await _setupService.GetAsync(_tenantContext.TenantId!.Value, cancellationToken);
        return setup is null ? NotFound() : Ok(setup);
    }

    [HttpPut]
    [Authorize(Policy = PolicyNames.RequireTenant)]
    [RequirePermission(Permissions.TenantManage)]
    [ProducesResponseType(typeof(RestaurantSetupDto), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> Save(
        [FromBody] SaveRestaurantSetupRequest request,
        CancellationToken cancellationToken)
    {
        var result = await _setupService.SaveAsync(
            _tenantContext.TenantId!.Value,
            request.TradingName,
            request.City,
            request.Phone,
            request.OutletName,
            request.GstNumber,
            request.FssaiNumber,
            cancellationToken);

        if (result.Succeeded)
        {
            return Ok(result.Setup);
        }

        if (result.StatusCode == StatusCodes.Status404NotFound)
        {
            return NotFound(new ProblemDetails { Title = "Not found", Detail = result.ErrorMessage });
        }

        return Problem(
            detail: result.ErrorMessage,
            statusCode: result.StatusCode,
            title: "Invalid setup");
    }
}

public sealed class SaveRestaurantSetupRequest
{
    public string TradingName { get; set; } = string.Empty;
    public string City { get; set; } = string.Empty;
    public string? Phone { get; set; }
    public string OutletName { get; set; } = string.Empty;
    public string? GstNumber { get; set; }
    public string? FssaiNumber { get; set; }
}
