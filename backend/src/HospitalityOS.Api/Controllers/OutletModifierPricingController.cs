using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
namespace HospitalityOS.Api.Controllers;
[ApiController,Authorize(Policy=PolicyNames.RequireTenant),RequireOutlet,RequirePermission(Permissions.TenantManage)]
[Route("api/tenants/current/menu/modifier-options/{option:guid}/outlet-pricing")]
public sealed class OutletModifierPricingController(IOutletModifierRepository repository,ITenantContext tenant,IOutletContext outlet,ICurrentUserService user,Microsoft.Extensions.Configuration.IConfiguration configuration):ControllerBase
{
    [HttpGet] public Task<IActionResult> Get(Guid option,CancellationToken ct)=>Run((t,o,u)=>repository.ReadAsync(t,o,u,option,ct));
    [HttpPut] public Task<IActionResult> Put(Guid option,OutletModifierPricingRequest request,CancellationToken ct)
        => request.IsAvailable is not bool available?Task.FromResult<IActionResult>(BadRequest("Availability is required.")):Run((t,o,u)=>repository.WriteAsync(t,o,u,option,request.PriceOverride,available,false,ct));
    [HttpDelete] public Task<IActionResult> Reset(Guid option,CancellationToken ct)=>Run((t,o,u)=>repository.WriteAsync(t,o,u,option,null,true,true,ct));
    private async Task<IActionResult> Run(Func<Guid,Guid,Guid,Task<OrderDataResult>> operation){
        if(tenant.TenantId is not Guid t||outlet.OutletId is not Guid o||user.UserId is not Guid u)return Forbid();
        if(!string.Equals(configuration["OutletPricing:Enabled"],"true",StringComparison.OrdinalIgnoreCase))return Problem(statusCode:503,detail:"Outlet pricing is disabled.");
        try{var result=await operation(t,o,u);return result.StatusCode==200?Ok(result.Data):Problem(statusCode:result.StatusCode,detail:result.Error);}
        catch(LiveDiningAccessException){return Forbid();}
    }
}
public sealed record OutletModifierPricingRequest(decimal? PriceOverride,bool? IsAvailable);
