using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Infrastructure.Persistence;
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
        if (tenantContext.TenantId is not Guid tenantId)
            return Problem(statusCode: 400, title: "Tenant context missing", detail: "An active tenant context is required.");
        var result = await service.GetAsync(tenantId, cancellationToken);
        return result is null ? NotFound() : Ok(result);
    }

    [HttpGet("collection")]
    [RequireOutlet(AllowAssigned = true)]
    [RequirePermission(Permissions.BillingRead)]
    [RequirePermission(Permissions.PaymentsCollect)]
    public async Task<IActionResult> Collection([FromServices] RazorpayClient gateway, [FromServices] PaymentGateways gateways, [FromServices] BillingRepository repository, [FromServices] IOutletContext outlet, [FromServices] ICurrentUserService user, CancellationToken cancellationToken)
    {
        if (tenantContext.TenantId is not Guid tenantId || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        var data = await repository.OutletPolicyAsync(new(tenantId,o,u),false,null,cancellationToken);
        if (data.Data is null) return Problem(statusCode:503,detail:"Cannot verify outlet payment settings.");
        if (data.Data is OutletCollection methods)
        {
            if(methods.Policy.Online && !await gateways.For(methods.Policy.Gateway).ConnectedAsync(tenantId,cancellationToken))
                methods=methods with { Policy=methods.Policy with { Online=false } };
            return Ok(new {methods.Available,methods.Policy,methods.Cash,methods.Upi,methods.DebitCard,methods.CreditCard,
                testMode=methods.Policy.Online && (methods.Policy.Gateway=="cashfree" || gateway.Mode=="test")});
        }
        var result = await service.GetAsync(tenantId, cancellationToken);
        return result is null ? NotFound() : Ok(result);
    }

    [HttpPut]
    [RequirePermission(Permissions.TenantManage)]
    public async Task<IActionResult> Save([FromBody] PaymentPreferencesRequest request, CancellationToken cancellationToken)
    {
        if (tenantContext.TenantId is not Guid tenantId)
            return Problem(statusCode: 400, title: "Tenant context missing", detail: "An active tenant context is required.");
        if (request.Cash is null || request.Upi is null || request.DebitCard is null || request.CreditCard is null)
            return Problem(statusCode: 400, detail: "Provide all four payment preferences.");
        var preferences = new PaymentPreferences(request.Cash.Value, request.Upi.Value, request.DebitCard.Value, request.CreditCard.Value, request.Other);
        if (!preferences.HasEnabledMethod)
            return Problem(statusCode: 400, detail: "At least one payment method must be enabled.");
        var result = await service.SaveAsync(tenantId, preferences, cancellationToken);
        return result is null ? NotFound() : Ok(result);
    }
}

public sealed record PaymentPreferencesRequest(bool? Cash, bool? Upi, bool? DebitCard, bool? CreditCard, bool? Other = null);
