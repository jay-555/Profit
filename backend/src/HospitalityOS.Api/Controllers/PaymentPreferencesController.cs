using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Services;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace HospitalityOS.Api.Controllers;

[ApiController]
[Route("api/tenants/current/payment-preferences")]
[Authorize(Policy = PolicyNames.RequireTenant)]
public sealed class PaymentPreferencesController(PaymentPreferencesService service, ITenantContext tenantContext) : ControllerBase
{
    [HttpGet]
    [RequirePermission(Permissions.TenantManage)]
    public async Task<IActionResult> Get(CancellationToken cancellationToken)
    {
        var result = await service.GetAsync(tenantContext.TenantId!.Value, cancellationToken);
        return result is null ? NotFound() : Ok(result);
    }

    [HttpPut]
    [RequirePermission(Permissions.TenantManage)]
    public async Task<IActionResult> Save([FromBody] PaymentPreferencesRequest request, CancellationToken cancellationToken)
    {
        if (request.Cash is null || request.Upi is null || request.DebitCard is null || request.CreditCard is null)
            return Problem(statusCode: 400, detail: "Provide all four payment preferences.");
        var preferences = new PaymentPreferences(request.Cash.Value, request.Upi.Value, request.DebitCard.Value, request.CreditCard.Value);
        if (!preferences.HasEnabledMethod)
            return Problem(statusCode: 400, detail: "At least one payment method must be enabled.");
        var result = await service.SaveAsync(tenantContext.TenantId!.Value, preferences, cancellationToken);
        return result is null ? NotFound() : Ok(result);
    }
}

public sealed record PaymentPreferencesRequest(bool? Cash, bool? Upi, bool? DebitCard, bool? CreditCard);
