using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace HospitalityOS.Api.Controllers;

[ApiController, Authorize(Policy = PolicyNames.RequireTenant), RequireOutlet(AllowAssigned = true)]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
[Route("api/tenants/current")]
public sealed class SessionBillRequestsController(ISessionBillRequests repository, ITenantContext tenant,
    IOutletContext outlet, ICurrentUserService user, IConfiguration configuration) : ControllerBase
{
    [HttpPost("dining/sessions/{sessionId:guid}/bill-request"), Authorize(Policy = "WtrBillRequest")]
    public async Task<IActionResult> RequestBill(Guid sessionId, RequestSessionBill request, CancellationToken ct)
    {
        if (Scope() is not { } scope) return Forbid();
        if (!Enabled()) return StatusCode(503);
        if (sessionId == Guid.Empty || !BillRequestPolicy.Valid(request)) return BadRequest();
        return Result(await repository.RequestAsync(scope, sessionId, request, ct));
    }

    [HttpGet("dining/sessions/{sessionId:guid}/bill-request"), Authorize(Policy = "WtrBillRequest")]
    public async Task<IActionResult> Status(Guid sessionId, CancellationToken ct)
    {
        if (Scope() is not { } scope) return Forbid();
        if (!Enabled()) return StatusCode(503);
        return Result(await repository.StatusAsync(scope, sessionId, ct));
    }

    [HttpGet("billing/bill-requests"), RequirePermission(Permissions.BillingRead), RequirePermission(Permissions.BillingCheckout)]
    public async Task<IActionResult> Queue(CancellationToken ct, int offset = 0, int limit = 25, Guid? sessionId = null)
    {
        if (Scope() is not { } scope) return Forbid();
        if (!Enabled()) return StatusCode(503);
        if (sessionId.HasValue)
            return Result(await repository.QueueForSessionAsync(scope, sessionId.Value, ct));
        if (offset < 0 || limit is < 1 or > 50) return BadRequest();
        return Result(await repository.QueueAsync(scope, offset, limit, ct));
    }

    [HttpGet("billing/sessions/{sessionId:guid}/estimate")]
    [RequirePermission(Permissions.BillingRead), RequirePermission(Permissions.BillingCheckout)]
    public async Task<IActionResult> DeskEstimate(Guid sessionId, CancellationToken ct)
    {
        if (Scope() is not { } scope) return Forbid();
        if (!Enabled()) return StatusCode(503);
        return Result(await repository.DeskEstimateAsync(scope, sessionId, ct));
    }

    [HttpPost("billing/sessions/{sessionId:guid}/bill-request")]
    [RequirePermission(Permissions.BillingRead), RequirePermission(Permissions.BillingCheckout)]
    public async Task<IActionResult> RequestAtDesk(Guid sessionId, RequestSessionBill request, CancellationToken ct)
    {
        if (Scope() is not { } scope) return Forbid();
        if (!Enabled()) return StatusCode(503);
        return Result(await repository.RequestAtDeskAsync(scope, sessionId, request, ct));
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
