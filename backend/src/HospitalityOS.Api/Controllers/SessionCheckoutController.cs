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
[Route("api/tenants/current/billing/sessions/{sessionId:guid}")]
[RequirePermission(Permissions.BillingRead), RequirePermission(Permissions.BillingCheckout)]
public sealed class SessionCheckoutController(ISessionCheckout repository, ITenantContext tenant,
    IOutletContext outlet, ICurrentUserService user, IConfiguration configuration, Realtime.LiveTableNotifier notifier) : ControllerBase
{
    [HttpPost("preview")]
    public async Task<IActionResult> Preview(Guid sessionId, SessionPreviewRequest request, CancellationToken ct)
    {
        if (Scope() is not { } scope) return Forbid();
        if (!Enabled()) return StatusCode(503);
        return Result(await repository.PreviewSessionAsync(scope, sessionId, request, ct));
    }

    [HttpPost("issue")]
    public async Task<IActionResult> Issue(Guid sessionId, SessionIssueRequest request, CancellationToken ct)
    {
        if (Scope() is not { } scope) return Forbid();
        if (!Enabled()) return StatusCode(503);
        return await AfterChange(scope, await repository.IssueSessionAsync(scope, sessionId, request, ct));
    }

    [HttpPost("split")]
    public async Task<IActionResult> Split(Guid sessionId, SessionSplitRequest request, CancellationToken ct)
    {
        if (Scope() is not { } scope) return Forbid();
        if (!Enabled()) return StatusCode(503);
        return await AfterChange(scope, await repository.SplitSessionAsync(scope, sessionId, request, ct));
    }

    [HttpPost("split/undo")]
    public async Task<IActionResult> UndoSplit(Guid sessionId, SessionSplitUndoRequest request, CancellationToken ct)
    {
        if (Scope() is not { } scope) return Forbid();
        if (!Enabled()) return StatusCode(503);
        return await AfterChange(scope, await repository.UndoSplitAsync(scope, sessionId, request, ct));
    }

    private async Task<IActionResult> AfterChange<T>(BillingScope scope, BillingResult<T> result) where T : class
    {
        if (result.Outcome is BillingOutcome.Created or BillingOutcome.Success)
        {
            await notifier.OrdersAfterCommitAsync(scope.TenantId, scope.OutletId);
            await notifier.BillingAfterCommitAsync(scope.TenantId, scope.OutletId);
        }
        return Result(result);
    }

    private BillingScope? Scope() => tenant.TenantId is Guid t && outlet.OutletId is Guid o && user.UserId is Guid u
        ? new(t, o, u) : null;

    private bool Enabled() => new[] { "Orders:Enabled", "Kot:Enabled", "Billing:Enabled",
        "Billing:SessionEstimatesEnabled", "Billing:SessionRequestsEnabled", "Billing:SessionCheckoutEnabled" }
        .All(key => string.Equals(configuration[key], "true", StringComparison.OrdinalIgnoreCase));

    private IActionResult Result<T>(BillingResult<T> result) where T : class => result.Outcome switch
    {
        BillingOutcome.Created => StatusCode(201, result.Data),
        BillingOutcome.Success when result.Data is { } data => Ok(data),
        BillingOutcome.Forbidden => Forbid(),
        BillingOutcome.NotFound => NotFound(),
        BillingOutcome.Conflict => Conflict(new { code = result.ErrorCode }),
        BillingOutcome.Invalid => BadRequest(new { code = result.ErrorCode }),
        BillingOutcome.Unavailable when result.ErrorCode is "coupons_unavailable" =>
            StatusCode(503, new { code = "coupons_unavailable" }),
        _ => StatusCode(503)
    };
}
