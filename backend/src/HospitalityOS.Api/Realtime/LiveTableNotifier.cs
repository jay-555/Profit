using Microsoft.AspNetCore.SignalR;
namespace HospitalityOS.Api.Realtime;

public sealed class LiveTableNotifier(IHubContext<LiveTablesHub> hub, LiveTableSubscriptions subscriptions,
    LiveTableSubscriptionAccess access, IConfiguration configuration, ILogger<LiveTableNotifier> logger)
{
    public async Task AfterCommitAsync(Guid tenant,Guid outlet)
    {
        // Opt-in only after transport and security verification. Never use the request cancellation token after commit.
        if(!configuration.GetValue<bool>("Realtime:LiveTablesEnabled")) return;
        using var deadline=new CancellationTokenSource(TimeSpan.FromSeconds(2));
        try
        {
            foreach(var entry in subscriptions.ForOutlet(tenant,outlet))
            {
                if(deadline.IsCancellationRequested) break;
                if(!subscriptions.IsCurrent(entry)) continue;
                if(!await access.CanSubscribeAsync(entry.User,tenant,outlet,deadline.Token)) continue;
                if(!subscriptions.IsCurrent(entry)) continue;
                // No group broadcast: authorization is checked for each recipient.
                // No table IDs, guest details or tenant identifiers in the message.
                await hub.Clients.Client(entry.ConnectionId).SendAsync("FloorChanged",deadline.Token);
            }
        }
        catch(Exception ex)
        {
            // Delivery is best effort; a committed operation must still return success.
            logger.LogWarning("Live floor notification failed ({FailureType}); clients must refresh.",ex.GetType().Name);
        }
    }
}
