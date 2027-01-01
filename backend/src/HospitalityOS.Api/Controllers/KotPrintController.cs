using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Hosting;

namespace HospitalityOS.Api.Controllers;

[ApiController, Authorize(Policy = PolicyNames.RequireTenant), RequireOutlet(AllowAssigned = true), RequirePermission(Permissions.KotRead)]
[Route("api/tenants/current/kot")]
public sealed class KotPrintController(IKotPrintRepository prints, ITenantContext tenant, IOutletContext outlet, ICurrentUserService user, IHostEnvironment environment) : ControllerBase
{
    /// <summary>The kitchen slips waiting to print, with what goes on each. A print station polls this and reports back with the retry route.</summary>
    [HttpGet("print-queue")]
    public async Task<IActionResult> Queue([FromQuery] int limit, CancellationToken ct)
    {
        if (tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        var result = await prints.QueueAsync(t, o, u, limit <= 0 ? 20 : limit, ct);
        return result.Slips is null ? Problem(statusCode: result.StatusCode, detail: result.Error ?? "The print queue could not be read.") : Ok(result.Slips);
    }

    [HttpPost("tickets/{ticketId:guid}/print")]
    public Task<IActionResult> Print(Guid ticketId, PrintInput input, CancellationToken ct)
    {
        // Kitchen reprint records a printed outcome. A client-chosen "failed" result is only for development or tests.
        // The print station still reports a real printer failure through the retry route.
        if (string.Equals(input.Outcome, "failed", StringComparison.OrdinalIgnoreCase) && !AllowsSimulatedFailure())
            return Task.FromResult<IActionResult>(Problem(statusCode: 400, detail: "A failed print outcome cannot be requested here. Retry a job the printer reported as failed."));
        return Send(actor => prints.PrintAsync(actor.Tenant, actor.Outlet, actor.User, ticketId, input.OperationId, input.Outcome ?? "", ct));
    }

    [HttpPost("print-jobs/{jobId:guid}/retry")]
    public Task<IActionResult> Retry(Guid jobId, PrintRetryInput input, CancellationToken ct) =>
        Send(actor => prints.RetryAsync(actor.Tenant, actor.Outlet, actor.User, jobId, input.Outcome ?? "", ct));

    private async Task<IActionResult> Send(Func<(Guid Tenant, Guid Outlet, Guid User), Task<PrintJobResult>> work)
    {
        if (tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        var result = await work((t, o, u));
        return result.Job is null
            ? Problem(statusCode: result.StatusCode, detail: result.Error ?? "Print job could not be saved.")
            : StatusCode(result.StatusCode, result.Job);
    }

    private bool AllowsSimulatedFailure() => environment.IsDevelopment() || environment.IsEnvironment("Testing");
}

public sealed record PrintInput(Guid OperationId, string? Outcome);
public sealed record PrintRetryInput(string? Outcome);
