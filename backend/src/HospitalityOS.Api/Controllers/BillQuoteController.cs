using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace HospitalityOS.Api.Controllers;

/// <summary>The total with tax the order screen shows while dishes are added. It is a question only: nothing is saved.</summary>
[ApiController, Authorize(Policy = PolicyNames.RequireTenant), RequireOutlet(AllowAssigned = true)]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
[Route("api/tenants/current/billing/quote")]
[RequirePermission(Permissions.BillingRead), RequirePermission(Permissions.BillingCheckout)]
public sealed class BillQuoteController(ISessionBillQuotes quotes, ITenantContext tenant,
    IOutletContext outlet, ICurrentUserService user, IConfiguration configuration) : ControllerBase
{
    [HttpPost]
    public async Task<IActionResult> Quote(BillQuoteRequest request, CancellationToken ct)
    {
        if (tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        if (!string.Equals(configuration["Billing:Enabled"], "true", StringComparison.OrdinalIgnoreCase)) return StatusCode(503);
        if (!BillQuotePolicy.Valid(request)) return BadRequest();
        var result = await quotes.QuoteAsync(new(t, o, u), request, ct);
        return result.Outcome switch
        {
            BillingOutcome.Success when result.Data is { } data => Ok(data),
            BillingOutcome.Forbidden => Forbid(),
            BillingOutcome.NotFound => NotFound(),
            BillingOutcome.Conflict => Conflict(new { code = result.ErrorCode }),
            BillingOutcome.Invalid => BadRequest(),
            _ => StatusCode(503)
        };
    }
}
