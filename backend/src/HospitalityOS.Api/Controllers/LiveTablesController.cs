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
    [HttpPost("{id:guid}/open-order")]
    [RequirePermission(Permissions.TablesManage)]
    [RequirePermission(Permissions.TablesRead)]
    [RequirePermission(Permissions.OrdersRead)]
    [RequirePermission(Permissions.MenuRead)]
    public async Task<IActionResult> OpenOrder(Guid id, ScopedOpeningRequest request, CancellationToken ct)
    {
        if (tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        if (id == Guid.Empty || request.OperationId is not Guid operation || operation == Guid.Empty ||
            request.Version is not long version || version < 0 || request.GuestCount is not int guests || guests is < 1 or > 99)
            return Problem(statusCode: 400, detail: "Valid table, operation ID, version and guest count are required.");

        try
        {
            var result = await repository.OpenOrderSessionAsync(t, o, u, id, version, guests, request.Customer, operation, ct);
            return await OpeningResponse(result, t, o);
        }
        catch (LiveDiningAccessException) { return Forbid(); }
        catch (LiveDiningUnavailableException) { return Problem(statusCode: 503, detail: "Consolidated order seating is unavailable."); }
    }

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
            return await OpeningResponse(result, t, o);
        }
        catch (LiveDiningAccessException) { return Forbid(); }
        catch (LiveDiningUnavailableException) { return Problem(statusCode:503,detail:"Live dining schema is not available."); }
    }

    private async Task<IActionResult> OpeningResponse(LiveTableResult result, Guid tenantId, Guid outletId)
    {
        if (result.StatusCode == 200 && result.Receipt is { } receipt)
        {
            if (!result.Replayed) await notifier.AfterCommitAsync(tenantId, outletId);
            Response.Headers.CacheControl = "no-store";
            return Ok(receipt);
        }
        if (result.StatusCode is >= 200 and < 300) return Problem(statusCode: 503, detail: "Opening receipt unavailable.");
        return Problem(statusCode: result.StatusCode, detail: result.Error);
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
    public async Task<IActionResult> FindCustomer(DiningCustomerInput request, [FromServices] CustomerLookupThrottle throttle, CancellationToken ct)
    {
        if (tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        // Same per-user limit as the waiter lookup, so the ticket's phone search cannot be used to list numbers.
        if (!throttle.TryAcquire(u)) return Problem(statusCode: 429, detail: "Too many customer lookups. Try again shortly.");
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
            return result.SessionExists?Ok(new{customer=result.Customer,tags=result.Tags??[],allergyNote=result.AllergyNote,marketingConsent=result.MarketingConsent,business=result.Business}):NotFound();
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
            return result.SessionExists?Ok(new{sessionId,customer=result.Customer,tags=result.Tags??[],allergyNote=result.AllergyNote}):NotFound();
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

    [HttpPut("sessions/{sessionId:guid}/customer/consent")] [RequirePermission(Permissions.GuestsManage)]
    public async Task<IActionResult> SetCustomerConsent(Guid sessionId, CustomerConsentInput request, CancellationToken ct)
    {
        if (tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        if (request.Consent is not bool consent) return Problem(statusCode: 400, detail: "Choose whether the customer agrees.");
        try
        {
            var result = await repository.SetSessionCustomerConsentAsync(t, o, u, sessionId, consent, ct);
            return result.StatusCode == 204 ? NoContent() : Problem(statusCode: result.StatusCode, detail: result.Error);
        }
        catch (LiveDiningAccessException) { return Forbid(); }
        catch (LiveDiningUnavailableException) { return Problem(statusCode: 503, detail: "Marketing consent needs the crm_customer_consent database update."); }
    }

    public sealed record CustomerConsentInput(bool? Consent);

    [HttpPut("sessions/{sessionId:guid}/customer/business")] [RequirePermission(Permissions.GuestsManage)]
    public async Task<IActionResult> SetCustomerBusiness(Guid sessionId, CustomerBusiness request, CancellationToken ct)
    {
        if (tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        try
        {
            var result = await repository.SetSessionCustomerBusinessAsync(t, o, u, sessionId, request, ct);
            return result.StatusCode == 204 ? NoContent() : Problem(statusCode: result.StatusCode, detail: result.Error);
        }
        catch (LiveDiningAccessException) { return Forbid(); }
        catch (LiveDiningUnavailableException) { return Problem(statusCode: 503, detail: "GST details need the customer_gstin database update."); }
    }

    [HttpDelete("sessions/{sessionId:guid}/customer")] [RequirePermission(Permissions.GuestsManage)]
    public async Task<IActionResult> DetachCustomer(Guid sessionId, CancellationToken ct)
    {
        if (tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        try
        {
            var result = await repository.DetachCustomerAsync(t, o, u, sessionId, ct);
            return result.StatusCode == 204 ? NoContent() : Problem(statusCode: result.StatusCode, detail: result.Error);
        }
        catch (LiveDiningAccessException) { return Forbid(); }
        catch (LiveDiningUnavailableException) { return Problem(statusCode: 503, detail: "Removing a customer needs the crm_customer_entry database migration."); }
    }

    /// <summary>The outlet's customer rule: off, optional or required_before_bill.</summary>
    [HttpGet("customer-capture")] [RequirePermission(Permissions.TablesRead, orSetup: true)]
    public async Task<IActionResult> ReadCustomerCapture(CancellationToken ct)
    {
        if (tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        try { return Ok(new CustomerCaptureSetting(await repository.ReadCustomerCaptureAsync(t, o, u, ct))); }
        catch (LiveDiningAccessException) { return Forbid(); }
        catch (LiveDiningUnavailableException) { return Problem(statusCode: 503, detail: "Customer settings are unavailable."); }
    }

    [HttpPut("customer-capture")] [RequirePermission(Permissions.TenantManage)]
    public async Task<IActionResult> SaveCustomerCapture(CustomerCaptureSetting request, CancellationToken ct)
    {
        if (tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        try
        {
            var result = await repository.SaveCustomerCaptureAsync(t, o, u, request.Mode ?? "", ct);
            return result.StatusCode == 204 ? Ok(request) : Problem(statusCode: result.StatusCode, detail: result.Error);
        }
        catch (LiveDiningAccessException) { return Forbid(); }
        catch (LiveDiningUnavailableException) { return Problem(statusCode: 503, detail: "This setting needs the crm_customer_entry database migration."); }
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

    private IActionResult DeliverySchemaMissing() => Problem(statusCode: 503, detail: "Delivery needs the delivery_orders database migration.");

    [HttpGet("deliveries")] [RequirePermission(Permissions.TablesRead)]
    public async Task<IActionResult> ReadDeliveries(CancellationToken ct)
    {
        if (tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        try { var rows = await repository.ReadDeliveriesAsync(t, o, u, ct); Response.Headers.CacheControl = "no-store"; return Ok(rows); }
        catch (LiveDiningAccessException) { return Forbid(); }
        catch (LiveDiningUnavailableException) { return DeliverySchemaMissing(); }
    }

    [HttpPost("deliveries")] [RequirePermission(Permissions.TablesManage)]
    public async Task<IActionResult> OpenDelivery(DeliveryOpenRequest request, CancellationToken ct)
    {
        if (tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        if (request.OperationId is not Guid operation || operation == Guid.Empty) return Problem(statusCode: 400, detail: "An operation ID is required.");
        try
        {
            var result = await repository.OpenDeliveryAsync(t, o, u, operation, request.Customer, request.Address, ct);
            if (result.StatusCode == 200 && result.Delivery is { } delivery)
            {
                if (!result.Replayed) await notifier.AfterCommitAsync(t, o);
                Response.Headers.CacheControl = "no-store";
                return Ok(delivery);
            }
            return Problem(statusCode: result.StatusCode is >= 200 and < 300 ? 503 : result.StatusCode, detail: result.Error ?? "Delivery receipt unavailable.");
        }
        catch (LiveDiningAccessException) { return Forbid(); }
        catch (LiveDiningUnavailableException) { return DeliverySchemaMissing(); }
    }

    [HttpPost("deliveries/{sessionId:guid}/close")] [RequirePermission(Permissions.TablesManage)]
    public async Task<IActionResult> CloseDelivery(Guid sessionId, CancellationToken ct)
    {
        if (tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        try
        {
            var result = await repository.CloseDeliveryAsync(t, o, u, sessionId, ct);
            if (result.StatusCode == 204) { if (!result.Replayed) await notifier.AfterCommitAsync(t, o); return NoContent(); }
            return Problem(statusCode: result.StatusCode, detail: result.Error);
        }
        catch (LiveDiningAccessException) { return Forbid(); }
        catch (LiveDiningUnavailableException) { return DeliverySchemaMissing(); }
    }

    [HttpPut("deliveries/{sessionId:guid}/address")] [RequirePermission(Permissions.TablesManage)]
    public async Task<IActionResult> SaveDeliveryAddress(Guid sessionId, DeliveryAddressRequest request, CancellationToken ct)
    {
        if (tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        try
        {
            var result = await repository.SaveDeliveryAddressAsync(t, o, u, sessionId, request.Address, ct);
            if (result.StatusCode == 200 && result.Delivery is { } delivery) { await notifier.AfterCommitAsync(t, o); return Ok(delivery); }
            return Problem(statusCode: result.StatusCode, detail: result.Error);
        }
        catch (LiveDiningAccessException) { return Forbid(); }
        catch (LiveDiningUnavailableException) { return DeliverySchemaMissing(); }
    }

    private async Task<IActionResult> Change(Guid id,LiveTableRequest request,LiveTableAction action,CancellationToken ct)
    {
        if(tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        if(request.Version is not long v) return BadRequest("Version is required.");
        try {
            var result=await repository.ChangeAsync(t,o,u,id,action,v,request.GuestCount,ct,request.Customer,request.WaiterMemberId);
            if(result.StatusCode==204) { await notifier.AfterCommitAsync(t,o); return NoContent(); }
            return Problem(statusCode:result.StatusCode,detail:result.Error);
        } catch(LiveDiningAccessException) { return Forbid(); }
          catch(LiveDiningUnavailableException) { return Problem(statusCode:503,detail:"Live dining schema is not available."); }
    }
}
public sealed record ScopedOpeningRequest(Guid? OperationId, long? Version, int? GuestCount, DiningCustomerInput? Customer);
public sealed record CustomerCaptureSetting(string? Mode);
public sealed record TakeawayOpenRequest(Guid? OperationId, DiningCustomerInput? Customer = null);
public sealed record DeliveryOpenRequest(Guid? OperationId, DiningCustomerInput? Customer = null, string? Address = null);
public sealed record DeliveryAddressRequest(string? Address);
public sealed record LiveTableRequest(long? Version,int? GuestCount,DiningCustomerInput? Customer = null, Guid? WaiterMemberId = null);

public sealed record LiveTableTransferRequest(Guid? DestinationTableId,long? SourceVersion,long? DestinationVersion);
