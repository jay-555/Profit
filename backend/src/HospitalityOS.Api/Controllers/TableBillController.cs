using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace HospitalityOS.Api.Controllers;

/// <summary>
/// The Bill step of the table ticket. Staff who can check out (cashier, owner) read what a table owes and ask for its one bill,
/// then use the existing session preview, issue, payment and settle calls. Nothing here weakens those calls: the database still
/// only bills tables opened in session billing mode, and each request is tied to the exact amount the table owes at that moment.
/// </summary>
[ApiController, Authorize(Policy = PolicyNames.RequireTenant), RequireOutlet(AllowAssigned = true)]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
[Route("api/tenants/current/billing/sessions/{sessionId:guid}")]
[RequirePermission(Permissions.BillingRead), RequirePermission(Permissions.BillingCheckout)]
public sealed class TableBillController(ISessionBillRequests repository, ITenantContext tenant,
    IOutletContext outlet, ICurrentUserService user, IConfiguration configuration) : ControllerBase
{
    [HttpGet("estimate")]
    public async Task<IActionResult> Estimate(Guid sessionId, CancellationToken ct)
    {
        if (Scope() is not { } scope) return Forbid();
        if (!Enabled()) return StatusCode(503);
        return Result(await repository.CashierEstimateAsync(scope, sessionId, ct));
    }

    [HttpGet("bill-request")]
    public async Task<IActionResult> Status(Guid sessionId, CancellationToken ct)
    {
        if (Scope() is not { } scope) return Forbid();
        if (!Enabled()) return StatusCode(503);
        return Result(await repository.CashierStatusAsync(scope, sessionId, ct));
    }

    [HttpPost("bill-request")]
    public async Task<IActionResult> Request(Guid sessionId, RequestSessionBill request, CancellationToken ct)
    {
        if (Scope() is not { } scope) return Forbid();
        if (!Enabled()) return StatusCode(503);
        if (sessionId == Guid.Empty || !BillRequestPolicy.Valid(request)) return BadRequest();
        return Result(await repository.CashierRequestAsync(scope, sessionId, request, ct));
    }

    private BillingScope? Scope() => tenant.TenantId is Guid t && outlet.OutletId is Guid o && user.UserId is Guid u
        ? new(t, o, u) : null;

    private bool Enabled() => new[] { "Orders:Enabled", "Kot:Enabled", "Billing:Enabled",
        "Billing:SessionEstimatesEnabled", "Billing:SessionRequestsEnabled" }
        .All(key => string.Equals(configuration[key], "true", StringComparison.OrdinalIgnoreCase));

    private IActionResult Result<T>(BillingResult<T> result) where T : class => result.Outcome switch
    {
        BillingOutcome.Success when result.Data is { } data => Ok(data),
        BillingOutcome.Forbidden => Forbid(),
        BillingOutcome.NotFound => NotFound(),
        BillingOutcome.Conflict => Conflict(new { code = result.ErrorCode }),
        BillingOutcome.Invalid => BadRequest(),
        _ => StatusCode(503)
    };
}
