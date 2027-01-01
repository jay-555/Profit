using HospitalityOS.Api.Authorization;
using HospitalityOS.Api.Realtime;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
namespace HospitalityOS.Api.Controllers;

/// <summary>
/// The table ticket used by the order screen: read everything sent on a table, and send new items
/// (KOT or KOT &amp; Print) in one safe-to-retry call.
/// </summary>
[ApiController, Authorize(Policy=PolicyNames.RequireTenant), RequireOutlet(AllowAssigned = true)]
[Route("api/tenants/current/dining/sessions/{sessionId:guid}")]
public sealed class DiningTicketController(IDiningTicketRepository repository,ITenantContext tenant,IOutletContext outlet,ICurrentUserService user,
    IConfiguration configuration,IApprovalPinVerifier approvals,LiveTableNotifier notifier,ILogger<DiningTicketController> logger) : ControllerBase
{
    [HttpGet("ticket")] [RequirePermission(Permissions.OrdersRead)]
    public async Task<IActionResult> Ticket(Guid sessionId,CancellationToken ct)
    {
        if(Scope() is not var (t,o,u)) return Forbid();
        if(!OrdersEnabled()) return Problem(statusCode:503,detail:"Orders are not enabled.");
        try{
            var result=await repository.TicketAsync(t,o,u,sessionId,ct);
            return result.StatusCode==200?Ok(result.Ticket):Problem(statusCode:result.StatusCode,detail:result.Error);
        }catch(LiveDiningAccessException){return Forbid();}
    }

    [HttpPost("rounds")] [RequirePermission(Permissions.OrdersCreate)] [RequirePermission(Permissions.KotCreate)]
    public async Task<IActionResult> SendRound(Guid sessionId,SendRoundBody body,CancellationToken ct)
    {
        if(Scope() is not var (t,o,u)) return Forbid();
        if(!OrdersEnabled() || !KotEnabled()) return Problem(statusCode:503,detail:"Sending to the kitchen is not enabled.");
        var request=new SendRoundRequest(body.RoundId,
            (body.Lines??[]).Select(l=>new SendRoundLine(l.LineId,l.MenuItemId,l.VariantId,l.ModifierOptionIds??[],l.Quantity,l.Notes,l.UnitPrice,l.OpenItemName,l.StationId)).ToArray(),
            body.ExpectedSubtotal,body.Print);
        try{
            var result=await repository.SendRoundAsync(t,o,u,sessionId,request,ct);
            if(result.StatusCode==201) await PublishAsync(t,o);
            return result.StatusCode switch{
                201 => StatusCode(201,new SendRoundResponse(false,result.Ticket!)),
                200 => Ok(new SendRoundResponse(true,result.Ticket!)),
                _ => Refusal(result)
            };
        }catch(LiveDiningAccessException){return Forbid();}
    }

    /// <summary>First KOT on a table that may still be free: the table is opened and the items sent in one step.</summary>
    [HttpPost("~/api/tenants/current/dining/tables/{tableId:guid}/rounds")] [RequirePermission(Permissions.OrdersCreate)] [RequirePermission(Permissions.KotCreate)] [RequirePermission(Permissions.TablesRead)]
    public async Task<IActionResult> OpenAndSend(Guid tableId,SendRoundBody body,CancellationToken ct)
    {
        if(Scope() is not var (t,o,u)) return Forbid();
        if(!OrdersEnabled() || !KotEnabled()) return Problem(statusCode:503,detail:"Sending to the kitchen is not enabled.");
        var request=new SendRoundRequest(body.RoundId,
            (body.Lines??[]).Select(l=>new SendRoundLine(l.LineId,l.MenuItemId,l.VariantId,l.ModifierOptionIds??[],l.Quantity,l.Notes,l.UnitPrice,l.OpenItemName,l.StationId)).ToArray(),
            body.ExpectedSubtotal,body.Print);
        try{
            var result=await repository.OpenAndSendRoundAsync(t,o,u,tableId,request,ct);
            if(result.StatusCode==201) await PublishAsync(t,o);
            return result.StatusCode switch{
                201 => StatusCode(201,new SendRoundResponse(false,result.Ticket!)),
                200 => Ok(new SendRoundResponse(true,result.Ticket!)),
                _ => Refusal(result)
            };
        }catch(LiveDiningAccessException){return Forbid();}
    }

    /// <summary>Staff who can be named as the waiter or captain of a table at this outlet.</summary>
    [HttpGet("~/api/tenants/current/dining/waiters")] [RequirePermission(Permissions.OrdersRead)]
    public async Task<IActionResult> Waiters(CancellationToken ct)
    {
        if(Scope() is not var (t,o,u)) return Forbid();
        if(!OrdersEnabled()) return Problem(statusCode:503,detail:"Orders are not enabled.");
        try{ return Ok(await repository.ListWaitersAsync(t,o,u,ct)); }
        catch(LiveDiningAccessException){return Forbid();}
    }

    /// <summary>Open items used before at this outlet, so staff can add one again with one tap.</summary>
    [HttpGet("~/api/tenants/current/dining/open-items")] [RequirePermission(Permissions.OrdersOpenItem)]
    public async Task<IActionResult> OpenItems(CancellationToken ct)
    {
        if(Scope() is not var (t,o,u)) return Forbid();
        if(!OrdersEnabled()) return Problem(statusCode:503,detail:"Orders are not enabled.");
        try{ return Ok(await repository.ListOpenItemsAsync(t,o,u,ct)); }
        catch(LiveDiningAccessException){return Forbid();}
    }

    /// <summary>Changes how many guests are on the table.</summary>
    [HttpPut("guests")] [RequirePermission(Permissions.OrdersCreate)]
    public async Task<IActionResult> SetGuests(Guid sessionId,GuestsBody body,CancellationToken ct)
    {
        if(Scope() is not var (t,o,u)) return Forbid();
        if(!OrdersEnabled()) return Problem(statusCode:503,detail:"Orders are not enabled.");
        try{
            var result=await repository.SetGuestsAsync(t,o,u,sessionId,body.Guests,ct);
            if(result.StatusCode==200) await PublishAsync(t,o);
            return result.StatusCode==200?Ok(result.Ticket):Problem(statusCode:result.StatusCode,detail:result.Error);
        }catch(LiveDiningAccessException){return Forbid();}
    }

    /// <summary>Assigns or changes the waiter on a running table. Send a null member id to clear it.</summary>
    [HttpPut("waiter")] [RequirePermission(Permissions.OrdersCreate)]
    public async Task<IActionResult> SetWaiter(Guid sessionId,WaiterBody body,CancellationToken ct)
    {
        if(Scope() is not var (t,o,u)) return Forbid();
        if(!OrdersEnabled()) return Problem(statusCode:503,detail:"Orders are not enabled.");
        try{
            var result=await repository.SetWaiterAsync(t,o,u,sessionId,body.MemberId,ct);
            if(result.StatusCode==200) await PublishAsync(t,o);
            return result.StatusCode==200?Ok(result.Ticket):Problem(statusCode:result.StatusCode,detail:result.Error);
        }catch(LiveDiningAccessException){return Forbid();}
    }

    /// <summary>Sends an older not-yet-sent round on this table (made on the previous screens) to the kitchen.</summary>
    [HttpPost("rounds/{orderId:guid}/send")] [RequirePermission(Permissions.OrdersCreate)] [RequirePermission(Permissions.KotCreate)]
    public async Task<IActionResult> SendDraft(Guid sessionId,Guid orderId,SendDraftBody body,CancellationToken ct)
    {
        if(Scope() is not var (t,o,u)) return Forbid();
        if(!OrdersEnabled() || !KotEnabled()) return Problem(statusCode:503,detail:"Sending to the kitchen is not enabled.");
        try{
            var result=await repository.SendDraftAsync(t,o,u,sessionId,orderId,body?.Print??false,ct);
            if(result.StatusCode==201) await PublishAsync(t,o);
            return result.StatusCode switch{
                201 => StatusCode(201,new SendRoundResponse(false,result.Ticket!)),
                200 => Ok(new SendRoundResponse(true,result.Ticket!)),
                _ => Refusal(result)
            };
        }catch(LiveDiningAccessException){return Forbid();}
    }

    /// <summary>Cancels some or all of one sent item. After cooking starts a manager must approve, either by holding the right or by entering their employee id and PIN.</summary>
    [HttpPost("~/api/tenants/current/dining/order-items/{itemId:guid}/cancel")] [RequirePermission(Permissions.OrdersUpdate)]
    [Microsoft.AspNetCore.RateLimiting.EnableRateLimiting("pin")]
    public async Task<IActionResult> CancelItem(Guid itemId,CancelItemBody body,CancellationToken ct)
    {
        if(Scope() is not var (t,o,u)) return Forbid();
        if(!OrdersEnabled()) return Problem(statusCode:503,detail:"Orders are not enabled.");
        Guid? approver=null;
        if(!string.IsNullOrWhiteSpace(body.ApproverEmployeeId) || !string.IsNullOrEmpty(body.ApproverPin)){
            approver=await approvals.VerifyAsync(t,body.ApproverEmployeeId??"",body.ApproverPin??"",ct);
            if(approver is null) return Refusal(new SendRoundResult(403,Error:"The approver's employee ID or PIN is not right.",Code:"approval_invalid"));
        }
        var request=new CancelItemRequest(body.OperationId,body.Quantity,body.ReasonCode??"",body.Note,body.Outcome??"no_charge",approver);
        try{
            var result=await repository.CancelItemAsync(t,o,u,itemId,request,ct);
            if(result.StatusCode is 200 or 201){
                if(result.StatusCode==201) await PublishAsync(t,o);
                return Ok(new SendRoundResponse(result.Replayed,result.Ticket!));
            }
            return Refusal(new SendRoundResult(result.StatusCode,Error:result.Error,Code:result.Code));
        }catch(LiveDiningAccessException){return Forbid();}
    }

    /// <summary>Queues another copy of a kitchen slip. The slip is marked REPRINT because it is not the first print job for that ticket.</summary>
    [HttpPost("~/api/tenants/current/dining/kot-tickets/{ticketId:guid}/reprint")] [RequirePermission(Permissions.KotCreate)]
    public async Task<IActionResult> Reprint(Guid ticketId,ReprintBody body,CancellationToken ct)
    {
        if(Scope() is not var (t,o,u)) return Forbid();
        if(!OrdersEnabled() || !KotEnabled()) return Problem(statusCode:503,detail:"Kitchen tickets are not enabled.");
        try{
            var result=await repository.ReprintAsync(t,o,u,ticketId,body.OperationId,ct);
            if(result.StatusCode is 200 or 201) return Ok(new SendRoundResponse(result.Replayed,result.Ticket!));
            return Refusal(new SendRoundResult(result.StatusCode,Error:result.Error,Code:result.Code));
        }catch(LiveDiningAccessException){return Forbid();}
    }

    private ObjectResult Refusal(SendRoundResult result)
    {
        var problem=new ProblemDetails{Status=result.StatusCode,Detail=result.Error};
        if(result.Code is { } code) problem.Extensions["code"]=code;
        return new ObjectResult(problem){StatusCode=result.StatusCode};
    }

    private (Guid Tenant,Guid Outlet,Guid User)? Scope() =>
        tenant.TenantId is Guid t && outlet.OutletId is Guid o && user.UserId is Guid u ? (t,o,u) : null;

    private bool OrdersEnabled() => string.Equals(configuration["Orders:Enabled"],"true",StringComparison.OrdinalIgnoreCase);
    private bool KotEnabled() => string.Equals(configuration["Kot:Enabled"],"true",StringComparison.OrdinalIgnoreCase);

    // A committed send must not fail because a live update could not be delivered.
    private async Task PublishAsync(Guid tenantId,Guid outletId)
    {
        try{
            await notifier.OrdersAfterCommitAsync(tenantId,outletId);
            await notifier.KitchenAfterCommitAsync(tenantId,outletId);
        }catch(Exception ex){logger.LogWarning("Committed round notification failed ({FailureType}).",ex.GetType().Name);}
    }
}

public sealed record SendRoundLineBody(Guid LineId,Guid MenuItemId,Guid? VariantId,Guid[]? ModifierOptionIds,int Quantity,string? Notes,decimal? UnitPrice=null,string? OpenItemName=null,Guid? StationId=null);
public sealed record SendRoundBody(Guid RoundId,SendRoundLineBody[]? Lines,decimal? ExpectedSubtotal,bool Print=false);
public sealed record SendRoundResponse(bool Replayed,DiningTicket Ticket);

public sealed record CancelItemBody(Guid OperationId,int Quantity,string? ReasonCode,string? Note,string? Outcome,string? ApproverEmployeeId,string? ApproverPin);
public sealed record ReprintBody(Guid OperationId);
public sealed record SendDraftBody(bool Print=false);
public sealed record GuestsBody(int Guests);
public sealed record WaiterBody(Guid? MemberId);
