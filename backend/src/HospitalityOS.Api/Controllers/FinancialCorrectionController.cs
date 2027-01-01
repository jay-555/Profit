using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace HospitalityOS.Api.Controllers;

[ApiController, Authorize(Policy = PolicyNames.RequireTenant), RequireOutlet(AllowAssigned = true), RequirePermission(Permissions.BillingRead)]
[Route("api/tenants/current/billing")]
public sealed class FinancialCorrectionController(IFinancialCorrectionRepository corrections, ITenantContext tenant, IOutletContext outlet, ICurrentUserService user) : ControllerBase
{
    [HttpGet("bills/{billId:guid}/corrections")]
    public Task<IActionResult> List(Guid billId, CancellationToken ct) =>
        Send(actor => corrections.ListAsync(actor.Tenant, actor.Outlet, actor.User, billId, ct));

    [HttpPost("bills/{billId:guid}/corrections"), RequirePermission(Permissions.BillingCheckout)]
    public Task<IActionResult> Submit(Guid billId, CorrectionInput input, CancellationToken ct) =>
        Send(actor => corrections.RequestAsync(actor.Tenant, actor.Outlet, actor.User, billId, input.Kind ?? "", input.Reason ?? "", input.AmountMinor, input.OrderItemId, input.PaymentId, input.OperationId, ct));

    [HttpPost("corrections/{correctionId:guid}/approve"), RequirePermission(Permissions.BillingCheckout), RequirePermission(Permissions.OrdersCancel)]
    public Task<IActionResult> Approve(Guid correctionId, CancellationToken ct) =>
        Send(actor => corrections.ApproveAsync(actor.Tenant, actor.Outlet, actor.User, correctionId, ct));

    private async Task<IActionResult> Send(Func<(Guid Tenant, Guid Outlet, Guid User), Task<CorrectionResult>> work)
    {
        if (tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        var result = await work((t, o, u));
        if (result.StatusCode == 200 && result.Records is not null) return Ok(result.Records);
        if (result.Record is not null && result.StatusCode is 200 or 201) return StatusCode(result.StatusCode, result.Record);
        return Problem(statusCode: result.StatusCode, detail: result.Error ?? "Correction could not be saved.");
    }
}

public sealed record CorrectionInput(string? Kind, string? Reason, long AmountMinor, Guid? OrderItemId, Guid? PaymentId, Guid OperationId);
