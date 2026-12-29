using HospitalityOS.Api.Authorization;
using HospitalityOS.Api.Realtime;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace HospitalityOS.Api.Controllers;

/// <summary>
/// Makes a visit's bill free and closes it. Needs the same rights as settling, plus a manager's approval: either the person
/// asking may cancel orders, or a manager enters their employee id and PIN, as when a dish is cancelled after cooking starts.
/// </summary>
[ApiController, Authorize(Policy = PolicyNames.RequireTenant), RequireOutlet(AllowAssigned = true), Authorize(Policy = "WtrSessionSettlement")]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
[Route("api/tenants/current/billing/sessions/{sessionId:guid}/complimentary")]
public sealed class SessionComplimentaryController(IComplimentaryBills repository, IApprovalPinVerifier approvals, ITenantContext tenant,
    IOutletContext outlet, ICurrentUserService user, IConfiguration configuration, LiveTableNotifier notifier,
    ILogger<SessionComplimentaryController> logger) : ControllerBase
{
    private static readonly string[] Switches = ["Orders:Enabled", "Kot:Enabled", "Billing:Enabled", "Billing:SessionEstimatesEnabled",
        "Billing:SessionRequestsEnabled", "Billing:SessionCheckoutEnabled", "Billing:SettlementEnabled", "Billing:SessionSettlementEnabled"];

    [HttpPost, EnableRateLimiting("pin")]
    public async Task<IActionResult> Make(Guid sessionId, ComplimentaryBody body, CancellationToken ct)
    {
        if (tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        if (Switches.Any(k => !string.Equals(configuration[k], "true", StringComparison.OrdinalIgnoreCase)))
            return Problem(statusCode: 503, detail: "Free bills are disabled.");
        var request = new ComplimentaryRequest(body.OperationId, body.ReasonCode ?? "", body.Note, body.RequestId, body.ExpectedRevision, body.BillId);
        // Checked before the PIN, so a badly formed request never counts as a wrong try.
        if (sessionId == Guid.Empty || !ComplimentaryRules.Valid(request)) return BadRequest(new { code = "invalid_complimentary" });
        if (!string.IsNullOrWhiteSpace(body.ApproverEmployeeId) || !string.IsNullOrEmpty(body.ApproverPin))
        {
            if (await approvals.VerifyAsync(t, body.ApproverEmployeeId ?? "", body.ApproverPin ?? "", ct) is not { } approver)
                return StatusCode(403, new { code = "approval_invalid" });
            request = request with { ApprovedBy = approver };
        }
        var result = await repository.MakeComplimentaryAsync(new(t, o, u), sessionId, request, ct);
        if (result.Outcome == BillingOutcome.Success && result.Data is { } data)
        {
            try { await notifier.OrdersAfterCommitAsync(t, o); await notifier.BillingAfterCommitAsync(t, o); await notifier.AfterCommitAsync(t, o); }
            catch (Exception ex) { logger.LogWarning("Free bill notification failed ({FailureType}).", ex.GetType().Name); }
            return Ok(data);
        }
        return result.Outcome switch
        {
            BillingOutcome.Invalid => BadRequest(new { code = result.ErrorCode }),
            BillingOutcome.Forbidden when result.ErrorCode is { } code => StatusCode(403, new { code }),
            BillingOutcome.Forbidden => Forbid(),
            BillingOutcome.NotFound => NotFound(),
            BillingOutcome.Conflict => Conflict(new { code = result.ErrorCode }),
            _ => Problem(statusCode: 503, detail: "Free bills are unavailable. Nothing was saved; try again.")
        };
    }
}

public sealed record ComplimentaryBody(Guid OperationId, string? ReasonCode, string? Note, Guid? RequestId, string? ExpectedRevision,
    Guid? BillId, string? ApproverEmployeeId, string? ApproverPin);
