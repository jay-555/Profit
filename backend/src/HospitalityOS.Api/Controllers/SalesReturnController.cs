using HospitalityOS.Api.Authorization;
using HospitalityOS.Api.Realtime;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace HospitalityOS.Api.Controllers;

/// <summary>
/// Dishes given back on a paid bill. The person asking needs the billing rights, and a different person who may cancel orders
/// approves with their employee id and PIN. It records the refund and its credit note; it never sends money by itself.
/// </summary>
[ApiController, Authorize(Policy = PolicyNames.RequireTenant), RequireOutlet(AllowAssigned = true), RequirePermission(Permissions.BillingRead)]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
[Route("api/tenants/current/billing/bills/{billId:guid}/returns")]
public sealed class SalesReturnController(ISalesReturns repository, IApprovalPinVerifier approvals, ITenantContext tenant,
    IOutletContext outlet, ICurrentUserService user, LiveTableNotifier notifier, ILogger<SalesReturnController> logger) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> Read(Guid billId, CancellationToken ct) =>
        tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u ? Forbid()
            : Answer(await repository.ReturnsAsync(new(t, o, u), billId, ct));

    [HttpPost, EnableRateLimiting("pin"), RequirePermission(Permissions.BillingCheckout), RequirePermission(Permissions.PaymentsCollect)]
    public async Task<IActionResult> Make(Guid billId, SalesReturnBody body, CancellationToken ct)
    {
        if (tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        var request = new SalesReturnRequest(body.OperationId, body.Lines ?? [], body.ReasonCode ?? "", body.Note, body.RefundMethod ?? "", body.ExpectedTotalMinor);
        // Checked before the PIN, so a badly formed request never counts as a wrong try.
        if (billId == Guid.Empty || !SalesReturnRules.Valid(request)) return BadRequest(new { code = "invalid_return" });
        if (!string.IsNullOrWhiteSpace(body.ApproverEmployeeId) || !string.IsNullOrEmpty(body.ApproverPin))
        {
            if (await approvals.VerifyAsync(t, body.ApproverEmployeeId ?? "", body.ApproverPin ?? "", ct) is not { } approver)
                return StatusCode(403, new { code = "approval_invalid" });
            request = request with { ApprovedBy = approver };
        }
        var result = await repository.ReturnAsync(new(t, o, u), billId, request, ct);
        if (result.Outcome == BillingOutcome.Created)
        {
            try { await notifier.BillingAfterCommitAsync(t, o); }
            catch (Exception ex) { logger.LogWarning("Sales return notification failed ({FailureType}).", ex.GetType().Name); }
        }
        return Answer(result);
    }

    private IActionResult Answer<T>(BillingResult<T> result) where T : class => result.Outcome switch
    {
        BillingOutcome.Success or BillingOutcome.Created => Ok(result.Data),
        BillingOutcome.Invalid => BadRequest(new { code = result.ErrorCode }),
        BillingOutcome.Forbidden when result.ErrorCode is { } code => StatusCode(403, new { code }),
        BillingOutcome.Forbidden => Forbid(),
        BillingOutcome.NotFound => NotFound(new { code = result.ErrorCode }),
        BillingOutcome.Conflict => Conflict(new { code = result.ErrorCode }),
        _ => Problem(statusCode: 503, detail: "Sales returns are unavailable. Nothing was saved; try again.")
    };
}

public sealed record SalesReturnBody(Guid OperationId, SalesReturnPick[]? Lines, string? ReasonCode, string? Note, string? RefundMethod,
    long ExpectedTotalMinor, string? ApproverEmployeeId, string? ApproverPin);
