using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Services;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace HospitalityOS.Api.Controllers;

[ApiController]
[RequireOutlet(AllowAssigned = true)]
[Route("api/tenants/current/billing-preview")]
[Authorize(Policy = PolicyNames.RequireTenant)]
public sealed class BillingPreviewController(IRestaurantSetupService setupService, ITenantContext tenantContext) : ControllerBase
{
    [HttpPost]
    [RequirePermission(Permissions.BillingRead)]
    public async Task<IActionResult> Preview([FromBody] BillingPreviewInput input, CancellationToken cancellationToken)
    {
        if (tenantContext.TenantId is not Guid tenantId)
            return Problem(statusCode: 400, title: "Tenant context missing", detail: "An active tenant context is required.");
        var setup = await setupService.GetAsync(tenantId, cancellationToken);
        if (setup is null) return NotFound();
        if (setup.Currency != "INR" || string.IsNullOrWhiteSpace(setup.GstNumber))
            return Problem(statusCode: 400, detail: "Configure INR and GSTIN in General Setup before previewing registered restaurant GST.");
        try { return Ok(BillingPreview.Calculate(input, setup.GstScheme, setup.TaxMode)); }
        catch (ArgumentException error) { return Problem(statusCode: 400, detail: error.Message); }
    }
}
