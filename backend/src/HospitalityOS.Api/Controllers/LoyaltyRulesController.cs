using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace HospitalityOS.Api.Controllers;

/// <summary>The owner's loyalty rules: whether customers earn points, and how much spend gives one point.</summary>
[ApiController]
[Route("api/tenants/current/loyalty-rules")]
[Authorize(Policy = PolicyNames.RequireTenant)]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class LoyaltyRulesController(ILoyaltyRulesRepository repository, ITenantContext tenantContext,
    ICurrentUserService user) : ControllerBase
{
    [HttpGet]
    [RequirePermission(Permissions.BillingRead)]
    public async Task<IActionResult> Get(CancellationToken ct)
    {
        if (tenantContext.TenantId is not Guid tenantId) return Forbid();
        return await repository.GetAsync(tenantId, ct) is { } rules ? Ok(Response(rules)) : NotFound();
    }

    [HttpPut]
    [RequirePermission(Permissions.TenantManage)]
    public async Task<IActionResult> Save([FromBody] LoyaltyRulesRequest request, CancellationToken ct)
    {
        if (tenantContext.TenantId is not Guid tenantId || user.UserId is not Guid actor) return Forbid();
        if (request.Enabled is not bool enabled || request.SpendPerPointMinor is not long spend)
            return Problem(statusCode: 400, detail: "Say whether points are on and how much spend gives one point.");
        var rules = new LoyaltyRules(enabled, spend);
        if (!rules.Valid)
            return Problem(statusCode: 400, detail: "One point needs a spend of ₹1 to ₹10,00,000.");
        try
        {
            return await repository.SaveAsync(tenantId, actor, rules, ct) is { } saved ? Ok(Response(saved)) : NotFound();
        }
        catch (InvalidOperationException)
        {
            return Problem(statusCode: 503, detail: "Loyalty points need the customer_loyalty database update.");
        }
    }

    private static LoyaltyRulesResponse Response(LoyaltyRules rules) => new(rules.Enabled, rules.SpendPerPointMinor, rules.Configured);
}

public sealed record LoyaltyRulesRequest(bool? Enabled, long? SpendPerPointMinor);
public sealed record LoyaltyRulesResponse(bool Enabled, long SpendPerPointMinor, bool Configured);
