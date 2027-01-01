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
[ApiController,Authorize(Policy=PolicyNames.RequireTenant),RequireOutlet(AllowAssigned = true),Authorize(Policy="WtrSessionSettlement")]
[Route("api/tenants/current/billing/sessions/{sessionId:guid}/settle")]
public sealed class SessionSettlementController(ISessionSettlementRepository repository,ITenantContext tenant,IOutletContext outlet,ICurrentUserService user,IConfiguration configuration,LiveTableNotifier notifier,ILogger<SessionSettlementController> logger):ControllerBase
{
    [HttpPost]
    public async Task<IActionResult> Settle(Guid sessionId,SessionSettlementRequest input,CancellationToken ct)
    {
        if(tenant.TenantId is not Guid t||outlet.OutletId is not Guid o||user.UserId is not Guid u)return Forbid();
        if(new[]{"Orders:Enabled","Kot:Enabled","Billing:Enabled","Billing:SettlementEnabled","Billing:SessionSettlementEnabled"}.Any(k=>!string.Equals(configuration[k],"true",StringComparison.OrdinalIgnoreCase)))
            return Problem(statusCode:503,detail:"Visit settlement is disabled.");
        var result=await repository.SettleAsync(new(t,o,u),sessionId,input,ct);
        if(result.Outcome==BillingOutcome.Success){
            try{await notifier.OrdersAfterCommitAsync(t,o); await notifier.BillingAfterCommitAsync(t,o); await notifier.AfterCommitAsync(t,o);}catch(Exception ex){logger.LogWarning("Settlement notification failed ({FailureType}).",ex.GetType().Name);}
            return Ok(result.Data);
        }
        return Problem(statusCode:result.Outcome switch{BillingOutcome.Invalid=>400,BillingOutcome.Forbidden=>403,BillingOutcome.NotFound=>404,BillingOutcome.Conflict=>409,_=>503},detail:"Visit settlement not verified. Refresh and check payment and kitchen status before retrying.");
    }
}
