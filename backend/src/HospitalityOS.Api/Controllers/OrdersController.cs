using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
namespace HospitalityOS.Api.Controllers;
[ApiController, Authorize(Policy=PolicyNames.RequireTenant), RequireOutlet, RequirePermission(Permissions.TenantManage)]
[Route("api/tenants/current/orders")]
public sealed class OrdersController(IOrderRepository repository, ITenantContext tenant,IOutletContext outlet,ICurrentUserService user,Microsoft.Extensions.Configuration.IConfiguration configuration):ControllerBase
{
    [HttpPost] public Task<IActionResult> Create(CreateOrderRequest request,CancellationToken ct)
        => Run((t,o,u)=>repository.CreateAsync(t,o,u,request.SessionId,request.OrderId,ct));
    [HttpGet("{id:guid}")] public Task<IActionResult> Get(Guid id,CancellationToken ct)
        => Run((t,o,u)=>repository.ReadAsync(t,o,u,id,ct));
    [HttpPost("{id:guid}/cancel")] public Task<IActionResult> Cancel(Guid id,CancelOrderRequest request,CancellationToken ct)
        => Run((t,o,u)=>repository.CancelAsync(t,o,u,id,request.Version??-1,request.Reason??"",ct));
    private async Task<IActionResult> Run(Func<Guid,Guid,Guid,Task<OrderResult>> operation){
        if(tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        if(!string.Equals(configuration["Orders:Enabled"],"true",StringComparison.OrdinalIgnoreCase)) return Problem(statusCode:503,detail:"Orders are not enabled.");
        try {
            var result=await operation(t,o,u);
            if(result.StatusCode==201) return CreatedAtAction(nameof(Get),new{id=result.Order!.Id},result.Order);
            if(result.StatusCode==200) return Ok(result.Order);
            return Problem(statusCode:result.StatusCode,detail:result.Error);
        } catch(LiveDiningAccessException){return Forbid();}
    }
}
public sealed record CreateOrderRequest(Guid OrderId,Guid SessionId);
public sealed record CancelOrderRequest(long? Version,string? Reason);
