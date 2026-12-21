using HospitalityOS.Api.Realtime;
using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
namespace HospitalityOS.Api.Controllers;
[ApiController, Authorize(Policy=PolicyNames.RequireTenant), RequireOutlet(AllowAssigned = true)]
[Route("api/tenants/current/orders")]
public sealed class OrdersController(IOrderRepository repository, ITenantContext tenant,IOutletContext outlet,ICurrentUserService user,Microsoft.Extensions.Configuration.IConfiguration configuration,LiveTableNotifier notifier,ILogger<OrdersController> logger):ControllerBase
{
    [HttpPost] [RequirePermission(Permissions.OrdersCreate)] public Task<IActionResult> Create(CreateOrderRequest request,CancellationToken ct)
        => Run((t,o,u)=>repository.CreateAsync(t,o,u,request.SessionId,request.OrderId,ct,request.RequireNoDraft),OrderNotificationMutation.Create);
    [HttpGet("{id:guid}")] [RequirePermission(Permissions.OrdersRead)] public Task<IActionResult> Get(Guid id,CancellationToken ct)
        => RunData((t,o,u)=>repository.DetailsAsync(t,o,u,id,ct));
    [HttpGet] [RequirePermission(Permissions.OrdersRead)] public Task<IActionResult> List(CancellationToken ct,[FromQuery]int offset=0,[FromQuery]int limit=50)
        => RunData((t,o,u)=>repository.ListAsync(t,o,u,null,offset,limit,ct));
    [HttpGet("active-bills")]
    [RequirePermission(Permissions.OrdersRead)]
    [RequirePermission(Permissions.TablesRead)]
    public Task<IActionResult> ActiveBills(CancellationToken ct, [FromQuery] string? query = null,
        [FromQuery] bool paymentDue = false, [FromQuery] string? cursor = null, [FromQuery] int limit = 30)
        => RunData((t,o,u)=>repository.ActiveBillsAsync(t,o,u,query,paymentDue,cursor,limit,ct));
    [HttpGet("active-bills/open-by-phone")]
    [RequirePermission(Permissions.OrdersRead)]
    [RequirePermission(Permissions.TablesRead)]
    [RequirePermission(Permissions.GuestsRead)]
    public Task<IActionResult> OpenBillByPhone(CancellationToken ct, [FromQuery] string? phone = null)
        => RunData((t,o,u)=>repository.OpenBillByPhoneAsync(t,o,u,phone??"",ct));
    [HttpGet("session/{sessionId:guid}/visit")]
    [RequirePermission(Permissions.OrdersRead)]
    [RequirePermission(Permissions.TablesRead)]
    public Task<IActionResult> Visit(Guid sessionId, CancellationToken ct)
        => RunData((t,o,u)=>repository.VisitContextAsync(t,o,u,sessionId,ct));
    [HttpPost("takeaway")]
    [RequirePermission(Permissions.OrdersCreate)]
    [RequirePermission(Permissions.OrdersRead)]
    [RequirePermission(Permissions.OrdersUpdate)]
    [RequirePermission(Permissions.MenuRead)]
    [RequirePermission(Permissions.TablesRead)]
    public Task<IActionResult> OpenTakeaway(PosTakeawayOpenRequest request, CancellationToken ct)
        => RunData((t,o,u)=>repository.OpenTakeawayAsync(t,o,u,request,ct), OrderNotificationMutation.Create);
    [HttpPost("takeaway/merge")]
    [RequirePermission(Permissions.OrdersUpdate)]
    [RequirePermission(Permissions.TablesManage)]
    public Task<IActionResult> MergeTakeaway(TakeawayMergeRequest request, CancellationToken ct)
        => RunData((t,o,u)=>repository.MergeTakeawayAsync(t,o,u,request,ct), OrderNotificationMutation.Update);
    [HttpGet("coupons/{code}")]
    [RequirePermission(Permissions.BillingCheckout)]
    public Task<IActionResult> Coupon(string code, CancellationToken ct)
        => RunData((t,o,u)=>repository.ResolveCouponAsync(t,o,u,code,ct));
    [HttpGet("{id:guid}/events")] [RequirePermission(Permissions.OrdersRead)] public Task<IActionResult> Events(Guid id,CancellationToken ct,[FromQuery]int offset=0,[FromQuery]int limit=50)
        => RunData((t,o,u)=>repository.EventsAsync(t,o,u,id,offset,limit,ct));
    [HttpGet("session/{sessionId:guid}")] [RequirePermission(Permissions.OrdersRead)] public Task<IActionResult> Session(Guid sessionId,CancellationToken ct,[FromQuery]int offset=0,[FromQuery]int limit=50)
        => RunData((t,o,u)=>repository.ListAsync(t,o,u,sessionId,offset,limit,ct));
    [HttpPost("session-summaries")] [RequirePermission(Permissions.OrdersRead)] public Task<IActionResult> SessionSummaries(SessionSummaryRequest request,CancellationToken ct)
        => RunData((t,o,u)=>repository.SessionSummariesAsync(t,o,u,request.SessionIds??Array.Empty<Guid>(),ct));
    [HttpGet("effective-prices")] [RequirePermission(Permissions.OrdersRead)] public Task<IActionResult> EffectivePrices(CancellationToken ct)
        => RunData((t,o,u)=>repository.EffectivePricesAsync(t,o,u,ct));
    [HttpPost("modifier-validation")] [RequirePermission(Permissions.OrdersRead)] public Task<IActionResult> ValidateModifiers(ValidateOrderModifiersRequest request,CancellationToken ct)
        => RunData((t,o,u)=>repository.ValidateModifiersAsync(t,o,u,request.MenuItemId,request.ModifierOptionIds??Array.Empty<Guid>(),ct));
    [HttpPost("{id:guid}/items")] [RequirePermission(Permissions.OrdersUpdate)] public Task<IActionResult> Add(Guid id,AddOrderItemRequest request,CancellationToken ct)
        => RunData((t,o,u)=>repository.ChangeItemAsync(t,o,u,id,request.ItemId,request.MenuItemId,request.Version??-1,request.Quantity,request.Notes,OrderItemAction.Add,ct,request.VariantId,request.ModifierOptionIds,request.ExpectedLineTotal),OrderNotificationMutation.Update);
    [HttpPost("session/{sessionId:guid}/first-item")]
    [RequirePermission(Permissions.OrdersRead)]
    [RequirePermission(Permissions.OrdersUpdate)]
    public Task<IActionResult> AddFirstItem(Guid sessionId, FirstOrderItem request, CancellationToken ct)
    {
        if (!string.Equals(configuration["Orders:AtomicFirstItemEnabled"], "true", StringComparison.OrdinalIgnoreCase))
            return Task.FromResult<IActionResult>(Problem(statusCode: 503, detail: "Atomic item entry is unavailable."));
        return RunData((t, o, u) => repository.AddFirstItemAsync(t, o, u, sessionId, request, ct), OrderNotificationMutation.Update);
    }

    [HttpPut("{id:guid}/items/{itemId:guid}")] [RequirePermission(Permissions.OrdersUpdate)] public Task<IActionResult> Update(Guid id,Guid itemId,UpdateOrderItemRequest request,CancellationToken ct)
        => RunData((t,o,u)=>repository.ChangeItemAsync(t,o,u,id,itemId,null,request.Version??-1,request.Quantity,request.Notes,OrderItemAction.Update,ct),OrderNotificationMutation.Update);
    [HttpPut("{id:guid}/items/{itemId:guid}/customization")] [RequirePermission(Permissions.OrdersUpdate)] public Task<IActionResult> Customize(Guid id,Guid itemId,CustomizeOrderItemRequest request,CancellationToken ct)
        => RunData((t,o,u)=>repository.ChangeItemAsync(t,o,u,id,itemId,null,request.Version??-1,request.Quantity,request.Notes,OrderItemAction.Customize,ct,request.VariantId,request.ModifierOptionIds,request.ExpectedLineTotal),OrderNotificationMutation.Update);
    [HttpDelete("{id:guid}/items/{itemId:guid}")] [RequirePermission(Permissions.OrdersUpdate)] public Task<IActionResult> Remove(Guid id,Guid itemId,[FromQuery]long? version,CancellationToken ct)
        => RunData((t,o,u)=>repository.ChangeItemAsync(t,o,u,id,itemId,null,version??-1,0,null,OrderItemAction.Remove,ct),OrderNotificationMutation.Update);
    private async Task<IActionResult> RunData(Func<Guid,Guid,Guid,Task<OrderDataResult>> operation,OrderNotificationMutation mutation=OrderNotificationMutation.None){
        if(tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        if(!string.Equals(configuration["Orders:Enabled"],"true",StringComparison.OrdinalIgnoreCase)) return Problem(statusCode:503,detail:"Orders are not enabled.");
        try{
            var result=await operation(t,o,u);
            if (!result.Replayed) await PublishCommittedAsync(t,o,mutation,result.StatusCode);
            if (result.StatusCode == 409 && result.ConflictCode is { } code)
                return Conflict(new ProblemDetails { Status = 409, Title = "Order conflict", Detail = result.Error, Extensions = { ["code"] = code } });
            return result.StatusCode==200?Ok(result.Data):Problem(statusCode:result.StatusCode,detail:result.Error);
        }catch(LiveDiningAccessException){return Forbid();}
    }
    [HttpPost("{id:guid}/confirm")] [RequirePermission(Permissions.OrdersUpdate)] public Task<IActionResult> Confirm(Guid id,ConfirmOrderRequest request,CancellationToken ct)
        => RunData((t,o,u)=>repository.ConfirmAsync(t,o,u,id,request.Version??-1,ct,request.ExpectedSubtotal,request.CustomerAcknowledged),OrderNotificationMutation.Update);
    [HttpPost("{id:guid}/send-to-kitchen")]
    [RequirePermission(Permissions.OrdersRead)]
    [RequirePermission(Permissions.OrdersUpdate)]
    [RequirePermission(Permissions.KotCreate)]
    public Task<IActionResult> SendToKitchen(Guid id, SendOrderRound request, CancellationToken ct)
    {
        if (!configuration.GetValue<bool>("Orders:UnifiedDispatchEnabled") || !configuration.GetValue<bool>("Kot:Enabled"))
            return Task.FromResult<IActionResult>(Problem(statusCode: 503, detail: "Unified kitchen dispatch is unavailable."));
        return RunData(async (t, o, u) =>
        {
            var result = await repository.SendRoundAsync(t, o, u, id, request, ct);
            if (result.StatusCode == 200 && !result.Replayed) await notifier.KitchenAfterCommitAsync(t, o);
            return result;
        }, OrderNotificationMutation.Update);
    }
    [HttpPost("{id:guid}/cancel")] [RequirePermission(Permissions.OrdersCancel)] public Task<IActionResult> Cancel(Guid id,CancelOrderRequest request,CancellationToken ct)
        => Run((t,o,u)=>repository.CancelAsync(t,o,u,id,request.Version??-1,request.Reason??"",ct),OrderNotificationMutation.Update);
    private async Task<IActionResult> Run(Func<Guid,Guid,Guid,Task<OrderResult>> operation,OrderNotificationMutation mutation){
        if(tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        if(!string.Equals(configuration["Orders:Enabled"],"true",StringComparison.OrdinalIgnoreCase)) return Problem(statusCode:503,detail:"Orders are not enabled.");
        try {
            var result=await operation(t,o,u);
            await PublishCommittedAsync(t,o,mutation,result.StatusCode);
            if(result.StatusCode==201) return CreatedAtAction(nameof(Get),new{id=result.Order!.Id},result.Order);
            if(result.StatusCode==200) return Ok(result.Order);
            if(result.StatusCode==409 && result.ConflictCode is { } code)
                return Conflict(new ProblemDetails { Status=409, Title="Round unavailable",
                    Detail=result.Error, Extensions={ ["code"]=code } });
            return Problem(statusCode:result.StatusCode,detail:result.Error);
        } catch(LiveDiningAccessException){return Forbid();}
    }
    private async Task PublishCommittedAsync(Guid tenantId,Guid outletId,OrderNotificationMutation mutation,int status)
    {
        if(!OrderNotificationPolicy.ShouldPublish(mutation,status)) return;
        try { await notifier.OrdersAfterCommitAsync(tenantId,outletId); }
        catch(Exception ex) { logger.LogWarning("Committed order notification failed ({FailureType}).",ex.GetType().Name); }
    }
}
public sealed record CreateOrderRequest(Guid OrderId,Guid SessionId,bool RequireNoDraft=false);
public sealed record CancelOrderRequest(long? Version,string? Reason);

public sealed record AddOrderItemRequest(Guid ItemId,Guid MenuItemId,long? Version,int Quantity,string? Notes,Guid? VariantId=null,Guid[]? ModifierOptionIds=null,decimal? ExpectedLineTotal=null);
public sealed record ValidateOrderModifiersRequest(Guid MenuItemId,Guid[]? ModifierOptionIds);
public sealed record UpdateOrderItemRequest(long? Version,int Quantity,string? Notes);

public sealed record ConfirmOrderRequest(long? Version,decimal? ExpectedSubtotal=null,bool CustomerAcknowledged=false);

public sealed record CustomizeOrderItemRequest(long? Version,int Quantity,string? Notes,Guid? VariantId,Guid[] ModifierOptionIds,decimal? ExpectedLineTotal=null);

public sealed record SessionSummaryRequest(Guid[]? SessionIds);
