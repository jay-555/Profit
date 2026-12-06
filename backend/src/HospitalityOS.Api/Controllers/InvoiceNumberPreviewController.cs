using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Services;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace HospitalityOS.Api.Controllers;

[ApiController]
[RequireOutlet]
[Route("api/tenants/current/invoice-number-preview")]
[Authorize(Policy = PolicyNames.RequireTenant)]
public sealed class InvoiceNumberPreviewController(IRestaurantSetupService setupService, ITenantContext tenantContext) : ControllerBase
{
    [HttpGet]
    [RequirePermission(Permissions.TenantManage)]
    public async Task<IActionResult> Preview([FromQuery] DateOnly? date, [FromQuery] int sequence = 1, CancellationToken cancellationToken = default)
    {
        var setup = await setupService.GetAsync(tenantContext.TenantId!.Value, cancellationToken);
        if (setup is null) return NotFound();
        try
        {
            return Ok(InvoiceNumbering.Format(setup.InvoicePrefix, date ?? InvoiceNumbering.IndianDate(DateTimeOffset.UtcNow), sequence));
        }
        catch (ArgumentException error) { return Problem(statusCode: 400, detail: error.Message); }
    }
}
