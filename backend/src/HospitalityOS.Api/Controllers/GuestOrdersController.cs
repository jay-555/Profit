using HospitalityOS.Api.Authorization;
using HospitalityOS.Api.Realtime;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace HospitalityOS.Api.Controllers;

/// <summary>Orders guests sent from their table's QR code. Staff accept or decline each one; only accepted orders reach the kitchen.</summary>
[ApiController]
[Authorize(Policy = PolicyNames.RequireTenant)]
[RequireOutlet(AllowAssigned = true)]
[Route("api/tenants/current/guest-orders")]
public sealed class GuestOrdersController(IGuestOrderDeskRepository repository, ITenantContext tenant, IOutletContext outlet, ICurrentUserService user,
    IConfiguration configuration, LiveTableNotifier notifier, ILogger<GuestOrdersController> logger) : ControllerBase
{
    [HttpGet]
    [RequirePermission(Permissions.OrdersRead)]
    public async Task<IActionResult> Waiting(CancellationToken ct)
    {
        if (Scope() is not var (t, o, u)) return Forbid();
        // Every staff screen asks for this in the background, so a switched-off feature is an empty list and not an error.
        if (!OrderingEnabled()) return Ok(new GuestOrderDesk(false, []));
        try { return Ok(await repository.WaitingAsync(t, o, u, ct)); }
        catch (LiveDiningAccessException) { return Forbid(); }
    }

    [HttpPost("{id:guid}/accept")]
    [RequirePermission(Permissions.OrdersCreate)]
    [RequirePermission(Permissions.KotCreate)]
    public async Task<IActionResult> Accept(Guid id, AcceptGuestOrderBody body, CancellationToken ct)
    {
        if (Scope() is not var (t, o, u)) return Forbid();
        if (!OrderingEnabled()) return Problem(statusCode: 503, detail: "Sending to the kitchen is not enabled.");
        try
        {
            var result = await repository.AcceptAsync(t, o, u, id, body.Print, ct);
            if (result.StatusCode == 201) await PublishAsync(t, o);
            return Reply(result);
        }
        catch (LiveDiningAccessException) { return Forbid(); }
    }

    [HttpPost("{id:guid}/decline")]
    [RequirePermission(Permissions.OrdersCreate)]
    [RequirePermission(Permissions.KotCreate)]
    public async Task<IActionResult> Decline(Guid id, DeclineGuestOrderBody body, CancellationToken ct)
    {
        if (Scope() is not var (t, o, u)) return Forbid();
        if (GuestDecisionRules.Reason(body.Reason) is not { } reason)
            return Problem(statusCode: 400, detail: $"Give the guest a reason on one line, up to {GuestDecisionRules.MaxReasonLength} characters.");
        try { return Reply(await repository.DeclineAsync(t, o, u, id, reason, ct)); }
        catch (LiveDiningAccessException) { return Forbid(); }
    }

    private ObjectResult Reply(GuestDecisionResult result)
    {
        if (result.StatusCode is 200 or 201) return StatusCode(result.StatusCode, new GuestDecisionResponse(result.SessionId));
        var problem = new ProblemDetails { Status = result.StatusCode, Detail = result.Error };
        if (result.Code is { } code) problem.Extensions["code"] = code;
        return new ObjectResult(problem) { StatusCode = result.StatusCode };
    }

    private (Guid Tenant, Guid Outlet, Guid User)? Scope() =>
        tenant.TenantId is Guid t && outlet.OutletId is Guid o && user.UserId is Guid u ? (t, o, u) : null;

    private bool OrderingEnabled() => new[] { "Orders:Enabled", "Kot:Enabled" }
        .All(key => string.Equals(configuration[key], "true", StringComparison.OrdinalIgnoreCase));

    // The order is already in the kitchen, so a missed live update must not turn it into an error.
    private async Task PublishAsync(Guid tenantId, Guid outletId)
    {
        try
        {
            await notifier.AfterCommitAsync(tenantId, outletId);
            await notifier.OrdersAfterCommitAsync(tenantId, outletId);
            await notifier.KitchenAfterCommitAsync(tenantId, outletId);
        }
        catch (Exception ex) { logger.LogWarning("Accepted guest order notification failed ({FailureType}).", ex.GetType().Name); }
    }
}

public sealed record AcceptGuestOrderBody(bool Print = false);
public sealed record DeclineGuestOrderBody(string? Reason);
public sealed record GuestDecisionResponse(Guid? SessionId);
