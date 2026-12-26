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

    [HttpGet("outlet")]
    [Authorize(Policy = PolicyNames.RequireTenant)]
    [RequireOutlet]
    [RequirePermission(Permissions.TenantManage)]
    public Task<IActionResult> GetOutlet(CancellationToken cancellationToken) => Get(cancellationToken);

    [HttpPut("outlet")]
    [RequireOutlet]
    [RequirePermission(Permissions.TenantManage)]
    [Authorize(Policy = PolicyNames.RequireTenant)]
    public Task<IActionResult> SaveOutlet([FromBody] SaveRestaurantSetupRequest request, CancellationToken cancellationToken) => Save(request, cancellationToken);

    [HttpGet]
    [Authorize(Policy = PolicyNames.RequireTenant)]
    [ProducesResponseType(typeof(RestaurantSetupDto), StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> Get(CancellationToken cancellationToken)
    {
        if (_tenantContext.TenantId is not Guid tenantId)
            return Problem(statusCode: 400, title: "Tenant context missing", detail: "An active tenant context is required.");
        var setup = await _setupService.GetAsync(tenantId, cancellationToken);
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
        if (_tenantContext.TenantId is not Guid tenantId)
            return Problem(statusCode: 400, title: "Tenant context missing", detail: "An active tenant context is required.");
        var result = await _setupService.SaveAsync(
            tenantId,
            new RestaurantSetupInput(
                request.TradingName,
                request.LegalName,
                request.Pan,
                request.Currency,
                request.Timezone,
                request.City,
                request.State,
                request.Pincode,
                request.Address,
                request.Phone,
                request.OutletName,
                request.GstNumber,
                request.FssaiNumber,
                request.GstScheme,
                request.TaxMode,
                request.InvoicePrefix,
                request.OpenTime,
                request.CloseTime,
                request.Closures?
                    .Select(closure => new OutletClosureInput(closure.ClosedOn, closure.Reason))
                    .ToArray()),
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
    public string? LegalName { get; set; }
    public string? Pan { get; set; }
    public string? Currency { get; set; }
    public string? Timezone { get; set; }
    public string City { get; set; } = string.Empty;
    public string? State { get; set; }
    public string? Pincode { get; set; }
    public string? Address { get; set; }
    public string? Phone { get; set; }
    public string OutletName { get; set; } = string.Empty;
    public string? GstNumber { get; set; }
    public string? FssaiNumber { get; set; }
    public string? GstScheme { get; set; }
    public string? TaxMode { get; set; }
    public string? InvoicePrefix { get; set; }
    public string? OpenTime { get; set; }
    public string? CloseTime { get; set; }
    public List<OutletClosureRequest>? Closures { get; set; }
}

public sealed class OutletClosureRequest
{
    public string ClosedOn { get; set; } = string.Empty;
    public string? Reason { get; set; }
}
