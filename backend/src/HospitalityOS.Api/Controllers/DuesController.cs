using HospitalityOS.Api.Authorization;
using HospitalityOS.Api.Realtime;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace HospitalityOS.Api.Controllers;

/// <summary>
/// Dues of the outlet: bills settled with part left owing by a customer, and cash collected against them later.
/// Reading needs billing:read; collecting needs payments:collect too. The database checks both again.
/// </summary>
[ApiController, Authorize(Policy = PolicyNames.RequireTenant), RequireOutlet(AllowAssigned = true), RequirePermission(Permissions.BillingRead)]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
[Route("api/tenants/current/billing/dues")]
public sealed class DuesController(IDuesRepository repository, ITenantContext tenant, IOutletContext outlet, ICurrentUserService user,
    IConfiguration configuration, LiveTableNotifier notifier, ILogger<DuesController> logger) : ControllerBase
{
    private BillingScope? Scope() => tenant.TenantId is Guid t && outlet.OutletId is Guid o && user.UserId is Guid u ? new(t, o, u) : null;
    private bool Enabled() => new[] { "Billing:Enabled", "Billing:PaymentsEnabled" }
        .All(k => string.Equals(configuration[k], "true", StringComparison.OrdinalIgnoreCase));

    [HttpGet]
    public async Task<IActionResult> List([FromQuery] bool all, CancellationToken ct)
    {
        if (Scope() is not { } scope) return Forbid();
        if (!Enabled()) return Problem(statusCode: 503, detail: "Billing is disabled.");
        var result = await repository.ListAsync(scope, all, ct);
        return result.Outcome switch
        {
            BillingOutcome.Success when result.Data is { } list => Ok(list),
            BillingOutcome.Forbidden => Forbid(),
            _ => Problem(statusCode: 503, detail: "Due Amount is not available yet. Apply the tips and Due Amount update to the database.")
        };
    }

    [HttpPost("{paymentId:guid}/collect"), RequirePermission(Permissions.PaymentsCollect)]
    public async Task<IActionResult> Collect(Guid paymentId, DueCollectRequest request, CancellationToken ct)
    {
        if (Scope() is not { } scope) return Forbid();
        if (!Enabled()) return Problem(statusCode: 503, detail: "Billing is disabled.");
        var result = await repository.CollectAsync(scope, paymentId, request, ct);
        if (result.Outcome is BillingOutcome.Success or BillingOutcome.Created && result.Data is { } data)
        {
            try { await notifier.BillingAfterCommitAsync(scope.TenantId, scope.OutletId); }
            catch (Exception ex) { logger.LogWarning("Due collection notification failed ({FailureType}).", ex.GetType().Name); }
            return Ok(data);
        }
        return result.Outcome switch
        {
            BillingOutcome.Invalid => Problem(statusCode: 400, detail: "Provide the amount, the cash received and an operation id."),
            BillingOutcome.Forbidden => Forbid(),
            BillingOutcome.NotFound => NotFound(),
            BillingOutcome.Conflict => Conflict(new { code = result.ErrorCode }),
            _ => Problem(statusCode: 503, detail: "Due Amount is unavailable. Nothing was recorded; try again.")
        };
    }
}
