using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;

namespace HospitalityOS.Api.Realtime;

[Authorize]
public sealed class LiveTablesHub(LiveTableSubscriptionAccess access) : Hub
{
    private const string SubscriptionKey="live-table-group";
    public static string GroupName(Guid tenant,Guid outlet)=>$"live-tables:{tenant:N}:{outlet:N}";

    public async Task Subscribe(Guid tenantId,Guid outletId)
    {
        // Remove previous subscription before attempting a scope change.
        await Unsubscribe();
        if(!Guid.TryParse(Context.User?.FindFirstValue("sub"),out var user) ||
            !await access.CanSubscribeAsync(user,tenantId,outletId,Context.ConnectionAborted))
            throw new HubException("Outlet access denied.");
        var group=GroupName(tenantId,outletId);
        await Groups.AddToGroupAsync(Context.ConnectionId,group,Context.ConnectionAborted);
        Context.Items[SubscriptionKey]=group;
    }

    public async Task Unsubscribe()
    {
        if(Context.Items.TryGetValue(SubscriptionKey,out var value) && value is string group)
        {
            await Groups.RemoveFromGroupAsync(Context.ConnectionId,group,Context.ConnectionAborted);
            Context.Items.Remove(SubscriptionKey);
        }
    }
}
