using HospitalityOS.Api.Authorization;
using HospitalityOS.Api.Realtime;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Configuration;

namespace HospitalityOS.Api.Controllers;
[ApiController,Authorize(Policy=PolicyNames.RequireTenant),RequireOutlet(AllowAssigned = true),RequirePermission(Permissions.BillingCheckout),RequirePermission(Permissions.PaymentsCollect),RequirePermission(Permissions.BillingRead)]
[Route("api/tenants/current/billing/orders/{orderId:guid}/complete")]
public sealed class OrderSettlementController(IOrderSettlementRepository repository,ITenantContext tenant,IOutletContext outlet,ICurrentUserService user,IConfiguration configuration,LiveTableNotifier notifier,ILogger<OrderSettlementController> logger):ControllerBase
{
    [HttpPost]
    public async Task<IActionResult> Complete(Guid orderId,SettlementInput input,CancellationToken ct)
    {
        if(tenant.TenantId is not Guid t||outlet.OutletId is not Guid o||user.UserId is not Guid u)return Forbid();
        if(new[]{"Orders:Enabled","Kot:Enabled","Billing:Enabled","Billing:SettlementEnabled"}.Any(k=>!string.Equals(configuration[k],"true",StringComparison.OrdinalIgnoreCase)))
            return Problem(statusCode:503,detail:"Order settlement is disabled.");
        var grants = tenant.EffectivePermissions;
        if (grants is null || !(grants.Contains(Permissions.OrdersUpdate) || grants.Contains(Permissions.BillingSettle)))
            return Forbid();
        if(input.ExpectedVersion is not long version||version<0||orderId==Guid.Empty)return Problem(statusCode:400,detail:"Order and expected version required.");
        var result=await repository.CompleteAsync(new(t,o,u),orderId,version,ct);
        if(result.Outcome==BillingOutcome.Success){
            try{await notifier.OrdersAfterCommitAsync(t,o);await notifier.BillingAfterCommitAsync(t,o);}catch(Exception ex){logger.LogWarning("Settlement notification failed ({FailureType}).",ex.GetType().Name);}
            return Ok(result.Data);
        }
        return Problem(statusCode:result.Outcome switch{BillingOutcome.Invalid=>400,BillingOutcome.Forbidden=>403,BillingOutcome.NotFound=>404,BillingOutcome.Conflict=>409,_=>503},detail:"Order completion not verified. Refresh and check payment and kitchen status before retrying.");
    }
}
public sealed record SettlementInput(long? ExpectedVersion);
