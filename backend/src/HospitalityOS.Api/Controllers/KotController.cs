using HospitalityOS.Api.Realtime;
using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
namespace HospitalityOS.Api.Controllers;
[ApiController, Authorize(Policy=PolicyNames.RequireTenant), RequireOutlet(AllowAssigned = true)]
[Route("api/tenants/current/kot")]
public sealed class KotController(IKotRepository repository,ITenantContext tenant,IOutletContext outlet,ICurrentUserService user,Microsoft.Extensions.Configuration.IConfiguration configuration,LiveTableNotifier notifier):ControllerBase
{
    [HttpPost("dispatch")] [RequirePermission(Permissions.KotCreate)] public Task<IActionResult> Dispatch(KotDispatchRequest request,CancellationToken ct)
        => Run(async(t,o,u)=>{var r=await repository.DispatchAsync(t,o,u,request.OrderId,request.DispatchId,request.Version??-1,ct);if(r.StatusCode==201) await notifier.KitchenAfterCommitAsync(t,o);return new KotResult(r.StatusCode,r.Tickets,r.Error);});
    [HttpGet("tickets")] [RequirePermission(Permissions.KotRead)] public Task<IActionResult> List(CancellationToken ct,[FromQuery]Guid? stationId=null,[FromQuery]string? status=null,[FromQuery]int offset=0,[FromQuery]int limit=50)
        => Run((t,o,u)=>repository.ListAsync(t,o,u,stationId,status,offset,limit,ct));
    [HttpGet("orders/{orderId:guid}/tickets")] [RequirePermission(Permissions.KotRead)] [RequirePermission(Permissions.OrdersRead)] public Task<IActionResult> OrderTickets(Guid orderId,CancellationToken ct)
        => Run((t,o,u)=>repository.OrderTicketsAsync(t,o,u,orderId,ct));
    [HttpGet("tickets/{id:guid}")] [RequirePermission(Permissions.KotRead)] public Task<IActionResult> Detail(Guid id,CancellationToken ct)
        => Run((t,o,u)=>repository.DetailAsync(t,o,u,id,ct));
    [HttpGet("tickets/{id:guid}/events")] [RequirePermission(Permissions.KotRead)] public Task<IActionResult> Events(Guid id,CancellationToken ct,[FromQuery]int offset=0,[FromQuery]int limit=50)
        => Run((t,o,u)=>repository.EventsAsync(t,o,u,id,offset,limit,ct));
    [HttpPost("tickets/{id:guid}/start")] [RequirePermission(Permissions.KotUpdateStatus)] public Task<IActionResult> Start(Guid id,KotVersionRequest request,CancellationToken ct)=>Change(id,request,"start",ct);
    [HttpPost("tickets/{id:guid}/ready")] [RequirePermission(Permissions.KotUpdateStatus)] public Task<IActionResult> Ready(Guid id,KotVersionRequest request,CancellationToken ct)=>Change(id,request,"ready",ct);
    [HttpPost("tickets/{id:guid}/serve")] [RequirePermission(Permissions.KotUpdateStatus)] public Task<IActionResult> Serve(Guid id,KotVersionRequest request,CancellationToken ct)=>Change(id,request,"serve",ct);
    private Task<IActionResult> Change(Guid id,KotVersionRequest request,string action,CancellationToken ct)
        => Run(async(t,o,u)=>{var r=await repository.TransitionAsync(t,o,u,id,request.Version??-1,action,ct);if(r.StatusCode==200) await notifier.KitchenAfterCommitAsync(t,o);return r;});
    private async Task<IActionResult> Run(Func<Guid,Guid,Guid,Task<KotResult>> operation){
        if(tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        if(!string.Equals(configuration["Orders:Enabled"],"true",StringComparison.OrdinalIgnoreCase) ||
           !string.Equals(configuration["Kot:Enabled"],"true",StringComparison.OrdinalIgnoreCase)) return Problem(statusCode:503,detail:"Kitchen operations are not enabled.");
        try {
            var r=await operation(t,o,u);
            return r.StatusCode is 200 or 201?StatusCode(r.StatusCode,r.Data):Problem(statusCode:r.StatusCode,detail:r.Error);
        } catch(LiveDiningAccessException){return Forbid();}
    }
}
public sealed record KotDispatchRequest(Guid OrderId,Guid DispatchId,long? Version);
public sealed record KotVersionRequest(long? Version);
