using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace HospitalityOS.Api.Controllers;

[ApiController]
[Authorize(Policy = PolicyNames.RequireTenant)]
[Route("api/tenants/current/menu/tax-categories")]
public sealed class MenuTaxCategoriesController(
    ITenantContext tenantContext,
    IOutletTaxPolicyRepository repository) : MenuControllerBase(tenantContext)
{
    /// <summary>Lists the tax categories a dish can use and the outlets that still need a rule for each.</summary>
    [HttpGet]
    [RequirePermission(Permissions.MenuRead)]
    public async Task<IActionResult> GetTaxCategories(CancellationToken ct) =>
        TryGetTenantId(out var tenantId, out var errorResult)
            ? Ok(await repository.GetMenuCategoriesAsync(tenantId, ct))
            : errorResult!;
}
