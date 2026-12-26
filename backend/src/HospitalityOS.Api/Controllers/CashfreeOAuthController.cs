using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Npgsql;

namespace HospitalityOS.Api.Controllers;

public sealed record CashfreeOAuthCallbackRequest(Guid State, string Code, string? MerchantId);

[ApiController]
[Authorize(Policy = PolicyNames.RequireTenant)]
[RequirePermission(Permissions.TenantManage)]
[Route("api/tenants/current/payment-connections/cashfree/oauth")]
public sealed class CashfreeOAuthController(
    CashfreeOAuthService service,
    ITenantContext tenant,
    ICurrentUserService user) : ControllerBase
{
    [HttpGet]
    public Task<IActionResult> Status(CancellationToken ct)
    {
        if (tenant.TenantId is not Guid tenantId) return Task.FromResult<IActionResult>(Forbid());
        return ExecuteAsync(async () => Ok(await service.GetStatusAsync(tenantId, ct)));
    }

    [HttpPost("connect")]
    public Task<IActionResult> Connect(CancellationToken ct)
    {
        if (tenant.TenantId is not Guid tenantId || user.UserId is not Guid actorId)
            return Task.FromResult<IActionResult>(Forbid());
        return ExecuteAsync(async () =>
        {
            var (url, state) = await service.StartConnectAsync(tenantId, actorId, ct);
            return Ok(new { url, state = state.ToString("N") });
        });
    }

    [HttpPost("callback")]
    public Task<IActionResult> Callback(CashfreeOAuthCallbackRequest input, CancellationToken ct)
    {
        if (tenant.TenantId is not Guid tenantId || user.UserId is not Guid actorId)
            return Task.FromResult<IActionResult>(Forbid());
        return ExecuteAsync(async () =>
            Ok(await service.CompleteCallbackAsync(tenantId, actorId, input.State, input.Code, input.MerchantId, ct)));
    }

    [HttpPost("disconnect")]
    public Task<IActionResult> Disconnect(CancellationToken ct)
    {
        if (tenant.TenantId is not Guid tenantId) return Task.FromResult<IActionResult>(Forbid());
        return ExecuteAsync(async () =>
        {
            var disconnected = await service.DisconnectAsync(tenantId, ct);
            return disconnected ? Ok(new { connected = false }) : Conflict();
        });
    }

    private async Task<IActionResult> ExecuteAsync(Func<Task<IActionResult>> action)
    {
        try
        {
            return await action();
        }
        catch (CashfreeOnboardingException ex)
        {
            return Problem(statusCode: ex.StatusCode, detail: ex.Message);
        }
        catch (PostgresException ex) when (ex.SqlState is PostgresErrorCodes.UndefinedTable or PostgresErrorCodes.UndefinedColumn)
        {
            return Problem(statusCode: 503, detail: "Cashfree OAuth schema is not installed.");
        }
    }
}
