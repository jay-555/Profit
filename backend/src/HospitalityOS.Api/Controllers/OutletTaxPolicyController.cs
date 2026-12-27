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
[RequireOutlet(AllowAssigned = true)]
[Route("api/tenants/current/setup/tax-policies")]
public sealed class OutletTaxPolicyController(
    ITenantContext tenantContext,
    IOutletContext outletContext,
    ICurrentUserService currentUser,
    IOutletTaxPolicyRepository repository) : ControllerBase
{
    [HttpGet]
    [RequirePermission(Permissions.BillingRead, orSetup: true)]
    public async Task<IActionResult> Get(CancellationToken ct)
    {
        if (tenantContext.TenantId is not Guid tenantId || outletContext.OutletId is not Guid outletId)
            return Forbid();

        var overview = await repository.GetAsync(tenantId, outletId, ct);
        return overview is null ? NotFound() : Ok(overview);
    }

    [HttpPut]
    [RequirePermission(Permissions.TenantManage)]
    public async Task<IActionResult> Save([FromBody] SaveOutletTaxPoliciesRequest request, CancellationToken ct)
    {
        if (tenantContext.TenantId is not Guid tenantId || outletContext.OutletId is not Guid outletId)
            return Forbid();
        if (!currentUser.IsAuthenticated || currentUser.UserId is not Guid actorId)
            return Unauthorized();

        try
        {
            var overview = await repository.SaveAsync(tenantId, outletId, actorId, request, ct);
            return overview is null ? NotFound() : Ok(overview);
        }
        catch (ArgumentException ex)
        {
            return Problem(statusCode: 400, detail: ex.Message);
        }
        catch (PostgresException ex) when (ex.SqlState == "42P01")
        {
            return Problem(statusCode: 503, detail: "Outlet tax policy schema is not installed.");
        }
    }

    [HttpPost("apply-defaults")]
    [RequirePermission(Permissions.TenantManage)]
    public async Task<IActionResult> ApplyDefaults(CancellationToken ct)
    {
        if (tenantContext.TenantId is not Guid tenantId || outletContext.OutletId is not Guid outletId)
            return Forbid();
        if (!currentUser.IsAuthenticated || currentUser.UserId is not Guid actorId)
            return Unauthorized();

        try
        {
            var overview = await repository.ApplyDefaultsAsync(tenantId, outletId, actorId, ct);
            return overview is null ? NotFound() : Ok(overview);
        }
        catch (PostgresException ex) when (ex.SqlState == "42P01")
        {
            return Problem(statusCode: 503, detail: "Outlet tax policy schema is not installed.");
        }
    }
}
