using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Npgsql;

namespace HospitalityOS.Api.Controllers;

[ApiController]
[Authorize(Policy = PolicyNames.RequireTenant)]
[RequirePermission(Permissions.TenantManage)]
[Route("api/tenants/current/payment-connections/cashfree/onboarding")]
public sealed class CashfreeOnboardingController(
    CashfreeOnboardingService service,
    ITenantContext tenant,
    ICurrentUserService user) : ControllerBase
{
    [HttpGet]
    public Task<IActionResult> Status(CancellationToken ct)
    {
        if (tenant.TenantId is not Guid tenantId) return Task.FromResult<IActionResult>(Forbid());
        return ExecuteAsync(async () => Ok(await service.GetStatusAsync(tenantId, ct)));
    }

    [HttpPost("existing")]
    public Task<IActionResult> LinkExisting(LinkCashfreeMerchant input, CancellationToken ct)
    {
        if (tenant.TenantId is not Guid tenantId || user.UserId is not Guid actorId)
            return Task.FromResult<IActionResult>(Forbid());
        return ExecuteAsync(async () => Ok(await service.LinkExistingAsync(tenantId, actorId, user.Email, input, ct)));
    }

    [HttpPost("start")]
    public Task<IActionResult> Start(CancellationToken ct)
    {
        if (tenant.TenantId is not Guid tenantId || user.UserId is not Guid actorId)
            return Task.FromResult<IActionResult>(Forbid());
        return ExecuteAsync(async () =>
        {
            var result = await service.StartAsync(
                tenantId,
                actorId,
                tenant.TenantName ?? "BhookDesk Restaurant",
                user.Email,
                ct);
            return Ok(new { onboarding = result.Onboarding, onboardingLink = result.OnboardingLink });
        });
    }

    [HttpPost("link")]
    public Task<IActionResult> CreateLink(CancellationToken ct)
    {
        if (tenant.TenantId is not Guid tenantId) return Task.FromResult<IActionResult>(Forbid());
        return ExecuteAsync(async () =>
        {
            var link = await service.CreateLinkAsync(tenantId, ct);
            return Ok(new { onboardingLink = link });
        });
    }

    [HttpPost("refresh")]
    public Task<IActionResult> Refresh(CancellationToken ct)
    {
        if (tenant.TenantId is not Guid tenantId) return Task.FromResult<IActionResult>(Forbid());
        return ExecuteAsync(async () => Ok(await service.RefreshStatusAsync(tenantId, ct)));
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
            return Problem(statusCode: 503, detail: "Cashfree onboarding schema is not installed.");
        }
    }
}
