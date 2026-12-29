using HospitalityOS.Api.Authorization;
using HospitalityOS.Api.Realtime;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace HospitalityOS.Api.Controllers;

/// <summary>
/// Settle with cash in one press: records the cash for the rest of a table bill and settles it in the same transaction,
/// so a dropped connection can never leave a bill paid but still open. Same rights as recording a payment plus settling.
/// </summary>
[ApiController, Authorize(Policy = PolicyNames.RequireTenant), RequireOutlet(AllowAssigned = true), Authorize(Policy = "WtrSessionSettlement")]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
[Route("api/tenants/current/billing/sessions/{sessionId:guid}/settle-cash")]
public sealed class SessionCashSettleController(ISessionSettlementRepository repository, ITenantContext tenant, IOutletContext outlet,
    ICurrentUserService user, IConfiguration configuration, LiveTableNotifier notifier, ILogger<SessionCashSettleController> logger) : ControllerBase
{
    private static readonly string[] Switches =
        ["Orders:Enabled", "Kot:Enabled", "Billing:Enabled", "Billing:PaymentsEnabled", "Billing:SettlementEnabled", "Billing:SessionSettlementEnabled"];

    [HttpPost]
    public async Task<IActionResult> Settle(Guid sessionId, SessionCashSettleRequest input, CancellationToken ct)
    {
        if (tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        if (Switches.Any(k => !string.Equals(configuration[k], "true", StringComparison.OrdinalIgnoreCase)))
            return Problem(statusCode: 503, detail: "Cash settlement is disabled.");
        var result = await repository.SettleCashAsync(new(t, o, u), sessionId, input, ct);
        if (result.Outcome == BillingOutcome.Success && result.Data is { } data)
        {
            try { await notifier.OrdersAfterCommitAsync(t, o); await notifier.BillingAfterCommitAsync(t, o); await notifier.AfterCommitAsync(t, o); }
            catch (Exception ex) { logger.LogWarning("Cash settlement notification failed ({FailureType}).", ex.GetType().Name); }
            return Ok(data);
        }
        return result.Outcome switch
        {
            BillingOutcome.Invalid => Problem(statusCode: 400, detail: "Provide the bill, its version, the cash amount and both operation ids."),
            BillingOutcome.Forbidden => Forbid(),
            BillingOutcome.NotFound => NotFound(),
            BillingOutcome.Conflict => Conflict(new { code = result.ErrorCode }),
            _ => Problem(statusCode: 503, detail: "Cash settlement is unavailable. Nothing was recorded; try again.")
        };
    }
}
