using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace HospitalityOS.Api.Controllers;

[ApiController, Authorize(Policy = PolicyNames.RequireTenant), RequireOutlet(AllowAssigned = true)]
[Route("api/tenants/current/dining/sessions")]
public sealed class SessionPayableController(ISessionPayableRepository repository, ITenantContext tenant,
    IOutletContext outlet, ICurrentUserService user, IConfiguration configuration) : ControllerBase
{
    [HttpGet("{sessionId:guid}/payable"), Authorize(Policy = "WtrSessionPayable")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    public async Task<IActionResult> Get(Guid sessionId, CancellationToken ct)
    {
        if (tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u)
            return Forbid();
        if (sessionId == Guid.Empty) return BadRequest();
        if (new[] { "Orders:Enabled", "Kot:Enabled", "Billing:Enabled", "Billing:SessionEstimatesEnabled" }
            .Any(key => !string.Equals(configuration[key], "true", StringComparison.OrdinalIgnoreCase)))
            return Problem(statusCode: 503, title: "Session estimates disabled");

        var result = await repository.EstimateAsync(new(t, o, u), sessionId, ct);
        return result.Outcome switch
        {
            BillingOutcome.Success when result.Data is { } data => Ok(new
            {
                data.SessionId, currency = "INR", issued = false, data.AsOf, data.Revision,
                data.CalculationVersion, data.DraftSubtotalMinor, data.ConfirmedPayableMinor
            }),
            BillingOutcome.Forbidden => Forbid(),
            BillingOutcome.NotFound => NotFound(),
            BillingOutcome.Conflict => Problem(statusCode: 409, title: "Session no longer eligible for an estimate"),
            _ => Problem(statusCode: 503, title: "Session estimate unavailable")
        };
    }
}
