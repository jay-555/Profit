using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Configuration;

namespace HospitalityOS.Api.Controllers;

[ApiController, Authorize(Policy=PolicyNames.RequireTenant), RequireOutlet, RequirePermission(Permissions.TenantManage), RequirePermission(Permissions.BillingRead)]
[Route("api/tenants/current/billing/bills/{billId:guid}/receipt")]
public sealed class BillReceiptController(IBillReceiptRepository repository,ITenantContext tenant,IOutletContext outlet,ICurrentUserService user,IConfiguration configuration):ControllerBase
{
    [HttpGet]
    [ResponseCache(NoStore=true,Location=ResponseCacheLocation.None)]
    public async Task<IActionResult> Get(Guid billId,CancellationToken ct)
    {
        if(tenant.TenantId is not Guid t||outlet.OutletId is not Guid o||user.UserId is not Guid u)return Forbid();
        if(new[]{"Orders:Enabled","Kot:Enabled","Billing:Enabled"}.Any(k=>!string.Equals(configuration[k],"true",StringComparison.OrdinalIgnoreCase)))
            return Problem(statusCode:503,detail:"Billing is disabled.");
        var result=await repository.ReceiptAsync(new(t,o,u),billId,ct);
        if(result.Outcome==BillingOutcome.Success)return Ok(result.Data);
        return Problem(statusCode:result.Outcome switch {BillingOutcome.Invalid=>400,BillingOutcome.Forbidden=>403,BillingOutcome.NotFound=>404,_=>503},detail:"Receipt unavailable in the selected outlet.");
    }
}
