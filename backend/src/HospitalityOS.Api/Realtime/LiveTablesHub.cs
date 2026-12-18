using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;

namespace HospitalityOS.Api.Realtime;

[Authorize]
public sealed class LiveTablesHub(LiveTableSubscriptionAccess access, LiveTableSubscriptions subscriptions,IConfiguration configuration) : Hub
{
    private const string SubscriptionKey="live-table-group";
    public static string GroupName(Guid tenant,Guid outlet)=>$"live-tables:{tenant:N}:{outlet:N}";

    public async Task<bool> Subscribe(Guid tenantId,Guid outletId)
    {
        // Remove previous subscription before attempting a scope change.
        await Unsubscribe();
        var pin=Context.User?.FindFirstValue("pin_session");
        if(!Guid.TryParse(Context.User?.FindFirstValue("sub"),out var user) ||
            !await access.CanSubscribeAsync(user,tenantId,outletId,Context.ConnectionAborted,pinSession:pin))
            throw new HubException("Outlet access denied.");
        var group=GroupName(tenantId,outletId);
        await Groups.AddToGroupAsync(Context.ConnectionId,group,Context.ConnectionAborted);
        Context.Items[SubscriptionKey]=group;
        subscriptions.Set(new(Context.ConnectionId,user,tenantId,outletId,pin));
        return configuration.GetValue<bool>("Realtime:LiveTablesEnabled")
            && (!configuration.GetValue<bool>("Orders:Enabled") || OrderRealtimeContract.Enabled(configuration))
            && (!configuration.GetValue<bool>("Kot:Enabled") || configuration.GetValue<bool>("Realtime:KotEnabled"));
    }

    public override Task OnDisconnectedAsync(Exception? exception)
    {
        subscriptions.Remove(Context.ConnectionId);
        return base.OnDisconnectedAsync(exception);
    }

    public async Task Unsubscribe()
    {
        subscriptions.Remove(Context.ConnectionId);
        if(Context.Items.TryGetValue(SubscriptionKey,out var value) && value is string group)
        {
            await Groups.RemoveFromGroupAsync(Context.ConnectionId,group,Context.ConnectionAborted);
            Context.Items.Remove(SubscriptionKey);
        }
    }
}
