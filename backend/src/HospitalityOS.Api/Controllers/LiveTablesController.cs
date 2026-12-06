using HospitalityOS.Api.Authorization;
using HospitalityOS.Api.Realtime;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
namespace HospitalityOS.Api.Controllers;
[ApiController, Authorize(Policy=PolicyNames.RequireTenant), RequireOutlet, RequirePermission(Permissions.TenantManage)]
[Route("api/tenants/current/live-tables")]
public sealed class LiveTablesController(ILiveDiningRepository repository, ITenantContext tenant, IOutletContext outlet, ICurrentUserService user, LiveTableNotifier notifier) : ControllerBase
{
    [HttpGet] public Task<IActionResult> Get(CancellationToken ct)=>Read(null,ct);
    [HttpGet("{id:guid}")] public Task<IActionResult> GetOne(Guid id,CancellationToken ct)=>Read(id,ct);
    private async Task<IActionResult> Read(Guid? id,CancellationToken ct)
    {
        if(tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        try {
            var rows=await repository.ReadAsync(t,o,u,ct);
            if(id is null) return Ok(rows);
            var row=rows.FirstOrDefault(x=>x.TableId==id);
            return row is null?NotFound():Ok(row);
        } catch(LiveDiningAccessException) { return Forbid(); }
          catch(LiveDiningUnavailableException) { return Problem(statusCode:503,detail:"Live dining schema is not available."); }
    }
    [HttpPost("{id:guid}/open")] public Task<IActionResult> Open(Guid id,LiveTableRequest request,CancellationToken ct)=>Change(id,request,LiveTableAction.Open,ct);
    [HttpPost("{id:guid}/close")] public Task<IActionResult> Close(Guid id,LiveTableRequest request,CancellationToken ct)=>Change(id,request,LiveTableAction.Close,ct);
    [HttpPost("{id:guid}/ready")] public Task<IActionResult> Ready(Guid id,LiveTableRequest request,CancellationToken ct)=>Change(id,request,LiveTableAction.Ready,ct);
    [HttpPost("{id:guid}/transfer")]
    public async Task<IActionResult> Transfer(Guid id, LiveTableTransferRequest request, CancellationToken ct)
    {
        if(tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        if(request.DestinationTableId is not Guid d || request.SourceVersion is not long sv || request.DestinationVersion is not long dv) return BadRequest("Destination and both versions are required.");
        try {
            var result=await repository.TransferAsync(t,o,u,id,d,sv,dv,ct);
            if(result.StatusCode==204) { await notifier.AfterCommitAsync(t,o); return NoContent(); }
            return Problem(statusCode:result.StatusCode,detail:result.Error);
        } catch(LiveDiningAccessException) { return Forbid(); }
          catch(LiveDiningUnavailableException) { return Problem(statusCode:503,detail:"Live dining schema is not available."); }
    }
    [HttpPost("{id:guid}/merge")]
    public async Task<IActionResult> Merge(Guid id, LiveTableTransferRequest request, CancellationToken ct)
    {
        if(tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        if(request.DestinationTableId is not Guid d || request.SourceVersion is not long sv || request.DestinationVersion is not long dv) return BadRequest("Destination and both versions are required.");
        try {
            var result=await repository.MergeAsync(t,o,u,id,d,sv,dv,ct);
            if(result.StatusCode==204) { await notifier.AfterCommitAsync(t,o); return NoContent(); }
            return Problem(statusCode:result.StatusCode,detail:result.Error);
        } catch(LiveDiningAccessException) { return Forbid(); }
          catch(LiveDiningUnavailableException) { return Problem(statusCode:503,detail:"Live dining schema is not available."); }
    }
    [HttpPost("{id:guid}/release")]
    public async Task<IActionResult> Release(Guid id, LiveTableRequest request, CancellationToken ct)
    {
        if(tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        if(request.Version is not long v) return BadRequest("Version is required.");
        try {
            var result=await repository.ReleaseAsync(t,o,u,id,v,ct);
            if(result.StatusCode==204) { await notifier.AfterCommitAsync(t,o); return NoContent(); }
            return Problem(statusCode:result.StatusCode,detail:result.Error);
        } catch(LiveDiningAccessException) { return Forbid(); }
          catch(LiveDiningUnavailableException) { return Problem(statusCode:503,detail:"Live dining schema is not available."); }
    }
    private async Task<IActionResult> Change(Guid id,LiveTableRequest request,LiveTableAction action,CancellationToken ct)
    {
        if(tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        if(request.Version is not long v) return BadRequest("Version is required.");
        try {
            var result=await repository.ChangeAsync(t,o,u,id,action,v,request.GuestCount,ct);
            if(result.StatusCode==204) { await notifier.AfterCommitAsync(t,o); return NoContent(); }
            return Problem(statusCode:result.StatusCode,detail:result.Error);
        } catch(LiveDiningAccessException) { return Forbid(); }
          catch(LiveDiningUnavailableException) { return Problem(statusCode:503,detail:"Live dining schema is not available."); }
    }
}
public sealed record LiveTableRequest(long? Version,int? GuestCount);

public sealed record LiveTableTransferRequest(Guid? DestinationTableId,long? SourceVersion,long? DestinationVersion);
