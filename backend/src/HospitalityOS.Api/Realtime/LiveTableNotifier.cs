using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.SignalR;
namespace HospitalityOS.Api.Realtime;

public sealed class LiveTableNotifier(IHubContext<LiveTablesHub> hub, LiveTableSubscriptions subscriptions,
    LiveTableSubscriptionAccess access, IConfiguration configuration, ILogger<LiveTableNotifier> logger)
{
    public Task AfterCommitAsync(Guid tenant,Guid outlet) => NotifyAsync(tenant,outlet,"FloorChanged");
    public Task OrdersAfterCommitAsync(Guid tenant,Guid outlet) => NotifyAsync(tenant,outlet,OrderRealtimeContract.EventName);

    public Task KitchenAfterCommitAsync(Guid tenant,Guid outlet) => NotifyAsync(tenant,outlet,"KitchenChanged");

    private bool Enabled(string key) => string.Equals(configuration[key],"true",StringComparison.OrdinalIgnoreCase);

    private async Task NotifyAsync(Guid tenant,Guid outlet,string eventName)
    {
        // Opt-in only after transport and security verification. Never use the request cancellation token after commit.
        if(eventName=="KitchenChanged" ? !(Enabled("Orders:Enabled") && Enabled("Kot:Enabled") && Enabled("Realtime:KotEnabled")) : eventName==OrderRealtimeContract.EventName ? !OrderRealtimeContract.Enabled(configuration) : !configuration.GetValue<bool>("Realtime:LiveTablesEnabled")) return;
        var permission = eventName switch
        {
            "KitchenChanged" => Permissions.KotRead,
            OrderRealtimeContract.EventName => Permissions.OrdersRead,
            _ => Permissions.TablesRead
        };
        using var deadline=new CancellationTokenSource(TimeSpan.FromSeconds(2));
        try
        {
            foreach(var entry in subscriptions.ForOutlet(tenant,outlet))
            {
                if(deadline.IsCancellationRequested) break;
                if(!subscriptions.IsCurrent(entry)) continue;
                try
                {
                    if(!await access.CanSubscribeAsync(entry.User,tenant,outlet,deadline.Token,permission)) continue;
                    if(!subscriptions.IsCurrent(entry)) continue;
                    // No group broadcast or sensitive payload. One failed recipient
                    // must not prevent delivery to the remaining authorized clients.
                    await hub.Clients.Client(entry.ConnectionId).SendAsync(eventName,deadline.Token);
                }
                catch(Exception ex) when(!deadline.IsCancellationRequested)
                {
                    logger.LogWarning("Scoped realtime recipient failed ({FailureType}); client must refresh.",ex.GetType().Name);
                }
            }
        }
        catch(Exception ex)
        {
            // Delivery is best effort; a committed operation must still return success.
            logger.LogWarning("Scoped realtime notification failed ({FailureType}); clients must refresh.",ex.GetType().Name);
        }
    }
}
