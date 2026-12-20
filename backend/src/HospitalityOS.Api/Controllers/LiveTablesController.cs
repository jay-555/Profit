using HospitalityOS.Api.Authorization;
using HospitalityOS.Api.Realtime;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Configuration;
namespace HospitalityOS.Api.Controllers;
[ApiController, Authorize(Policy=PolicyNames.RequireTenant), RequireOutlet(AllowAssigned = true)]
[Route("api/tenants/current/live-tables")]
public sealed class LiveTablesController(ILiveDiningRepository repository, ITenantContext tenant, IOutletContext outlet, ICurrentUserService user, LiveTableNotifier notifier, IConfiguration configuration) : ControllerBase
{
    [HttpGet] [RequirePermission(Permissions.TablesRead)] public Task<IActionResult> Get(CancellationToken ct)=>Read(null,ct);
    [HttpGet("{id:guid}")] [RequirePermission(Permissions.TablesRead)] public Task<IActionResult> GetOne(Guid id,CancellationToken ct)=>Read(id,ct);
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
    [HttpPost("{id:guid}/open")] [RequirePermission(Permissions.TablesManage)] public Task<IActionResult> Open(Guid id,LiveTableRequest request,CancellationToken ct)=>Change(id,request,LiveTableAction.Open,ct);
    [HttpPost("{id:guid}/open-scoped")] [Authorize(Policy="WtrScopedSessionOpen")]
    public async Task<IActionResult> OpenScoped(Guid id, ScopedOpeningRequest request, CancellationToken ct)
    {
        if (tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        if (request.OperationId is not Guid operation || operation == Guid.Empty || request.Version is not long version || version < 0 || request.GuestCount is null or < 1 or > 99 ||
            request.Customer is null || DiningCustomerRules.Normalize(request.Customer) is not { } customer)
            return Problem(statusCode:400, detail:"Valid operation ID, version, guest count and customer phone are required.");
        try
        {
            var result = await repository.OpenScopedSessionAsync(t,o,u,id,version,request.GuestCount,customer,ct,operation);
            if (result.StatusCode == 200 && result.Receipt is { } receipt)
            {
                if (!result.Replayed) await notifier.AfterCommitAsync(t,o);
                Response.Headers.CacheControl = "no-store";
                return Ok(receipt);
            }
            if (result.StatusCode is >= 200 and < 300) return Problem(statusCode:503,detail:"Opening receipt unavailable.");
            return Problem(statusCode:result.StatusCode,detail:result.Error);
        }
        catch (LiveDiningAccessException) { return Forbid(); }
        catch (LiveDiningUnavailableException) { return Problem(statusCode:503,detail:"Live dining schema is not available."); }
    }
    [HttpPost("{id:guid}/close")] [RequirePermission(Permissions.TablesManage)] public Task<IActionResult> Close(Guid id,LiveTableRequest request,CancellationToken ct)=>Change(id,request,LiveTableAction.Close,ct);
    [HttpPost("{id:guid}/ready")] [RequirePermission(Permissions.TablesManage)] public Task<IActionResult> Ready(Guid id,LiveTableRequest request,CancellationToken ct)=>Change(id,request,LiveTableAction.Ready,ct);
    [HttpPost("{id:guid}/transfer")] [RequirePermission(Permissions.TablesManage)]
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
    [HttpPost("{id:guid}/merge")] [RequirePermission(Permissions.TablesManage)]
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
    [HttpPost("{id:guid}/release")] [RequirePermission(Permissions.TablesManage)]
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
    [HttpPost("customers/lookup")] [RequirePermission(Permissions.GuestsRead)]
    public async Task<IActionResult> FindCustomer(DiningCustomerInput request, CancellationToken ct)
    {
        if (tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        if (DiningCustomerRules.NormalizePhone(request.Phone) is not { } phone)
            return Problem(statusCode: 400, detail: "Enter a valid phone number.");
        Response.Headers.CacheControl = "no-store";
        try
        {
            var match = await repository.FindCustomerAsync(t, o, u, phone, ct);
            return Ok(new { customer = match });
        }
        catch (LiveDiningAccessException) { return Forbid(); }
        catch (LiveDiningUnavailableException) { return Problem(statusCode: 503, detail: "Customer lookup is unavailable."); }
    }

    [HttpPost("customers/lookup-scoped")] [Authorize(Policy="WtrScopedCustomerLookup")]
    public async Task<IActionResult> FindScopedCustomer(DiningCustomerInput request, [FromServices] CustomerLookupThrottle throttle, CancellationToken ct)
    {
        Response.Headers.CacheControl="no-store";
        if (tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        if (!throttle.TryAcquire(u)) return Problem(statusCode:429,detail:"Too many customer lookups. Try again shortly.");
        if (DiningCustomerRules.NormalizePhone(request.Phone) is not { } phone)
            return Problem(statusCode:400,detail:"Enter a valid phone number.");
        try
        {
            var match=await repository.FindScopedCustomerAsync(t,o,u,phone,ct);
            return Ok(new { customer=match });
        }
        catch(LiveDiningAccessException) { return Forbid(); }
        catch(LiveDiningUnavailableException) { return Problem(statusCode:503,detail:"Customer lookup is unavailable."); }
    }

    [HttpGet("sessions/{sessionId:guid}/customer")]
    [RequirePermission(Permissions.TablesRead)] [RequirePermission(Permissions.GuestsRead)]
    public async Task<IActionResult> ReadSessionCustomer(Guid sessionId,CancellationToken ct)
    {
        Response.Headers.CacheControl="no-store";
        if(tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u)return Forbid();
        try
        {
            var result=await repository.ReadSessionCustomerAsync(t,o,u,sessionId,ct);
            return result.SessionExists?Ok(new{customer=result.Customer}):NotFound();
        }
        catch(LiveDiningAccessException){return Forbid();}
        catch(LiveDiningUnavailableException){return Problem(statusCode:503,detail:"Customer records are unavailable.");}
    }

    [HttpGet("sessions/{sessionId:guid}/customer-scoped")]
    [Authorize(Policy="WtrScopedCustomerLookup")]
    public async Task<IActionResult> ReadScopedSessionCustomer(Guid sessionId,[FromServices] CustomerLookupThrottle throttle,CancellationToken ct)
    {
        Response.Headers.CacheControl="no-store";
        if(tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u)return Forbid();
        if(!throttle.TryAcquire(u))return Problem(statusCode:429,detail:"Too many customer reads. Try again shortly.");
        if(sessionId==Guid.Empty)return BadRequest();
        try
        {
            var result=await repository.ReadScopedSessionCustomerAsync(t,o,u,sessionId,ct);
            return result.SessionExists?Ok(new{sessionId,customer=result.Customer}):NotFound();
        }
        catch(LiveDiningAccessException){return Forbid();}
        catch(LiveDiningUnavailableException){return Problem(statusCode:503,detail:"Customer records are unavailable.");}
    }

    [HttpPut("sessions/{sessionId:guid}/customer")] [RequirePermission(Permissions.GuestsManage)]
    public async Task<IActionResult> AttachCustomer(Guid sessionId, DiningCustomerInput request, CancellationToken ct)
    {
        if (tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        try
        {
            var result = await repository.AttachCustomerAsync(t, o, u, sessionId, request, ct);
            return result.StatusCode == 204 ? NoContent() : Problem(statusCode: result.StatusCode, detail: result.Error);
        }
        catch (LiveDiningAccessException) { return Forbid(); }
        catch (LiveDiningUnavailableException) { return Problem(statusCode: 503, detail: "Customer records are unavailable."); }
    }

    // Takeaway: orders without a table, called out by a daily token. Off unless Takeaway:Enabled is true.
    private bool TakeawayEnabled => configuration.GetValue("Takeaway:Enabled", false);
    private IActionResult TakeawayDisabled() => Problem(statusCode: 404, detail: "Takeaway is not enabled for this restaurant.");
    private IActionResult TakeawaySchemaMissing() => Problem(statusCode: 503, detail: "Takeaway needs the takeaway_sessions database migration.");

    [HttpGet("takeaways")] [RequirePermission(Permissions.TablesRead)]
    public async Task<IActionResult> ReadTakeaways(CancellationToken ct)
    {
        if (!TakeawayEnabled) return TakeawayDisabled();
        if (tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        try { var rows = await repository.ReadTakeawaysAsync(t, o, u, ct); Response.Headers.CacheControl = "no-store"; return Ok(rows); }
        catch (LiveDiningAccessException) { return Forbid(); }
        catch (LiveDiningUnavailableException) { return TakeawaySchemaMissing(); }
    }

    [HttpPost("takeaways")] [RequirePermission(Permissions.TablesManage)]
    public async Task<IActionResult> OpenTakeaway(TakeawayOpenRequest request, CancellationToken ct)
    {
        if (!TakeawayEnabled) return TakeawayDisabled();
        if (tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        if (request.OperationId is not Guid operation || operation == Guid.Empty) return Problem(statusCode: 400, detail: "An operation ID is required.");
        try
        {
            var result = await repository.OpenTakeawayAsync(t, o, u, operation, request.Customer, ct);
            if (result.StatusCode == 200 && result.Takeaway is { } takeaway)
            {
                if (!result.Replayed) await notifier.AfterCommitAsync(t, o);
                Response.Headers.CacheControl = "no-store";
                return Ok(takeaway);
            }
            return Problem(statusCode: result.StatusCode is >= 200 and < 300 ? 503 : result.StatusCode, detail: result.Error ?? "Takeaway receipt unavailable.");
        }
        catch (LiveDiningAccessException) { return Forbid(); }
        catch (LiveDiningUnavailableException) { return TakeawaySchemaMissing(); }
    }

    [HttpPost("takeaways/{sessionId:guid}/close")] [RequirePermission(Permissions.TablesManage)]
    public async Task<IActionResult> CloseTakeaway(Guid sessionId, CancellationToken ct)
    {
        if (!TakeawayEnabled) return TakeawayDisabled();
        if (tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        try
        {
            var result = await repository.CloseTakeawayAsync(t, o, u, sessionId, ct);
            if (result.StatusCode == 204) { if (!result.Replayed) await notifier.AfterCommitAsync(t, o); return NoContent(); }
            return Problem(statusCode: result.StatusCode, detail: result.Error);
        }
        catch (LiveDiningAccessException) { return Forbid(); }
        catch (LiveDiningUnavailableException) { return TakeawaySchemaMissing(); }
    }

    private async Task<IActionResult> Change(Guid id,LiveTableRequest request,LiveTableAction action,CancellationToken ct)
    {
        if(tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        if(request.Version is not long v) return BadRequest("Version is required.");
        try {
            var result=await repository.ChangeAsync(t,o,u,id,action,v,request.GuestCount,ct,request.Customer);
            if(result.StatusCode==204) { await notifier.AfterCommitAsync(t,o); return NoContent(); }
            return Problem(statusCode:result.StatusCode,detail:result.Error);
        } catch(LiveDiningAccessException) { return Forbid(); }
          catch(LiveDiningUnavailableException) { return Problem(statusCode:503,detail:"Live dining schema is not available."); }
    }
}
public sealed record ScopedOpeningRequest(Guid? OperationId, long? Version, int? GuestCount, DiningCustomerInput? Customer);
public sealed record TakeawayOpenRequest(Guid? OperationId, DiningCustomerInput? Customer = null);
public sealed record LiveTableRequest(long? Version,int? GuestCount,DiningCustomerInput? Customer = null);

public sealed record LiveTableTransferRequest(Guid? DestinationTableId,long? SourceVersion,long? DestinationVersion);
