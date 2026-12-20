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
    IConfiguration configuration,LiveTableNotifier notifier,ILogger<DiningTicketController> logger) : ControllerBase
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
            (body.Lines??[]).Select(l=>new SendRoundLine(l.LineId,l.MenuItemId,l.VariantId,l.ModifierOptionIds??[],l.Quantity,l.Notes)).ToArray(),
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

public sealed record SendRoundLineBody(Guid LineId,Guid MenuItemId,Guid? VariantId,Guid[]? ModifierOptionIds,int Quantity,string? Notes);
public sealed record SendRoundBody(Guid RoundId,SendRoundLineBody[]? Lines,decimal? ExpectedSubtotal,bool Print=false);
public sealed record SendRoundResponse(bool Replayed,DiningTicket Ticket);
