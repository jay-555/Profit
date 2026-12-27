using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace HospitalityOS.Api.Controllers;

/// <summary>The owner's bill rules: round-off to the rupee, and how much discount a cashier may give.</summary>
[ApiController]
[Route("api/tenants/current/billing-rules")]
[Authorize(Policy = PolicyNames.RequireTenant)]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class BillingRulesController(IBillingRulesRepository repository, ITenantContext tenantContext,
    ICurrentUserService user) : ControllerBase
{
    [HttpGet]
    [RequirePermission(Permissions.BillingRead, orSetup: true)]
    public async Task<IActionResult> Get(CancellationToken ct)
    {
        if (tenantContext.TenantId is not Guid tenantId) return Forbid();
        return await repository.GetAsync(tenantId, ct) is { } rules ? Ok(Response(rules)) : NotFound();
    }

    [HttpPut]
    [RequirePermission(Permissions.TenantManage)]
    public async Task<IActionResult> Save([FromBody] BillingRulesRequest request, CancellationToken ct)
    {
        if (tenantContext.TenantId is not Guid tenantId || user.UserId is not Guid actor) return Forbid();
        if (request.RoundToRupee is not bool round || request.CashierDiscountLimitBps is not int bps)
            return Problem(statusCode: 400, detail: "Provide round-off and the cashier discount limit.");
        var rules = new BillingRules(round, bps, request.CashierDiscountCapMinor, DuesEnabled: request.DuesEnabled);
        if (!rules.Valid)
            return Problem(statusCode: 400, detail: "The discount limit must be 0% to 100%, and the rupee cap 0 or more.");
        try
        {
            return await repository.SaveAsync(tenantId, actor, rules, ct) is { } saved ? Ok(Response(saved)) : NotFound();
        }
        catch (InvalidOperationException)
        {
            return Problem(statusCode: 503, detail: "Bill rules are not set up in this database yet.");
        }
    }

    private static BillingRulesResponse Response(BillingRules rules) =>
        new(rules.RoundToRupee, rules.CashierDiscountLimitBps, rules.CashierDiscountCapMinor, rules.Configured, rules.DuesEnabled);
}

public sealed record BillingRulesRequest(bool? RoundToRupee, int? CashierDiscountLimitBps, long? CashierDiscountCapMinor, bool? DuesEnabled = null);
public sealed record BillingRulesResponse(bool RoundToRupee, int CashierDiscountLimitBps, long? CashierDiscountCapMinor, bool Configured, bool? DuesEnabled);
