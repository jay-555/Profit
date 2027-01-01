using System.Threading.Channels;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.SignalR;
namespace HospitalityOS.Api.Realtime;

/// <summary>
/// Tells the screens following an outlet that something changed. The request that made the change only queues the
/// notice: checking each screen's access takes a few database calls per screen, and the change is already saved, so the
/// person who made it should not wait for that. <see cref="LiveTableNotificationWorker"/> delivers queued notices in order.
/// </summary>
public sealed class LiveTableNotifier(IHubContext<LiveTablesHub> hub, LiveTableSubscriptions subscriptions,
    LiveTableNotificationQueue queue, IConfiguration configuration, ILogger<LiveTableNotifier> logger)
{
    public Task AfterCommitAsync(Guid tenant,Guid outlet) => NotifyAsync(tenant,outlet,"FloorChanged");
    public Task OrdersAfterCommitAsync(Guid tenant,Guid outlet) => NotifyAsync(tenant,outlet,OrderRealtimeContract.EventName);

    public Task KitchenAfterCommitAsync(Guid tenant,Guid outlet) => NotifyAsync(tenant,outlet,"KitchenChanged");

    public Task BillingAfterCommitAsync(Guid tenant,Guid outlet) => NotifyAsync(tenant,outlet,"BillingChanged");

    // A revoked client must also revalidate. Never attach identities or grant details.
    public async Task RefreshAccessAsync(Guid tenant)
    {
        var ids=subscriptions.ForTenant(tenant).Where(subscriptions.IsCurrent).Select(x=>x.ConnectionId).ToArray();
        if(ids.Length==0)return;
        using var timeout=new CancellationTokenSource(TimeSpan.FromSeconds(2));
        try { await hub.Clients.Clients(ids).SendAsync("AccessChanged",timeout.Token); }
        catch(Exception ex) { logger.LogWarning("Access refresh failed ({Type})",ex.GetType().Name); }
    }

    private Task NotifyAsync(Guid tenant,Guid outlet,string eventName)
    {
        // Opt-in only after transport and security verification. Never use the request cancellation token after commit.
        if(!LiveTableNotificationSender.Enabled(configuration,eventName)) return Task.CompletedTask;
        if(!queue.TryEnqueue(new(tenant,outlet,eventName)))
            logger.LogWarning("Realtime notification queue unavailable; clients must refresh.");
        return Task.CompletedTask;
    }
}

public sealed record LiveTableNotification(Guid Tenant,Guid Outlet,string EventName);

/// <summary>Notices waiting to be delivered, oldest first.</summary>
public sealed class LiveTableNotificationQueue
{
    private readonly Channel<LiveTableNotification> channel=Channel.CreateUnbounded<LiveTableNotification>(new UnboundedChannelOptions{SingleReader=true});
    public bool TryEnqueue(LiveTableNotification notification)=>channel.Writer.TryWrite(notification);
    public ChannelReader<LiveTableNotification> Reader=>channel.Reader;
}

/// <summary>
/// Delivers queued notices. Notices already waiting for the same outlet go out together, so each screen's access is
/// checked once for all of them, and each screen still receives its events in the order they were raised.
/// </summary>
public sealed class LiveTableNotificationWorker(LiveTableNotificationQueue queue, IServiceScopeFactory scopes, ILogger<LiveTableNotificationWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            while(await queue.Reader.WaitToReadAsync(stoppingToken))
            {
                var waiting=new List<LiveTableNotification>();
                while(waiting.Count<256 && queue.Reader.TryRead(out var next)) waiting.Add(next);
                foreach(var outlet in waiting.GroupBy(x=>(x.Tenant,x.Outlet)))
                {
                    try
                    {
                        await using var scope=scopes.CreateAsyncScope();
                        await scope.ServiceProvider.GetRequiredService<LiveTableNotificationSender>()
                            .SendAsync(outlet.Key.Tenant,outlet.Key.Outlet,outlet.Select(x=>x.EventName).Distinct().ToArray());
                    }
                    catch(Exception ex)
                    {
                        logger.LogWarning("Scoped realtime notification failed ({FailureType}); clients must refresh.",ex.GetType().Name);
                    }
                }
            }
        }
        catch(OperationCanceledException) when(stoppingToken.IsCancellationRequested) { }
    }
}

/// <summary>Sends events to every current subscriber of an outlet that may see them.</summary>
public sealed class LiveTableNotificationSender(IHubContext<LiveTablesHub> hub, LiveTableSubscriptions subscriptions,
    LiveTableSubscriptionAccess access, ILogger<LiveTableNotificationSender> logger)
{
    public static bool Enabled(IConfiguration configuration,string eventName)
    {
        bool On(string key)=>string.Equals(configuration[key],"true",StringComparison.OrdinalIgnoreCase);
        return eventName=="KitchenChanged" ? On("Orders:Enabled") && On("Kot:Enabled") && On("Realtime:KotEnabled")
            : eventName==OrderRealtimeContract.EventName ? OrderRealtimeContract.Enabled(configuration)
            : configuration.GetValue<bool>("Realtime:LiveTablesEnabled");
    }

    /// <summary>The permission a screen needs for this event, or null when any live read permission will do.</summary>
    public static string? PermissionFor(string eventName) => eventName switch
    {
        // Carries no data. What each person may see is checked when their screen fetches the alerts.
        "NotificationsChanged" => null,
        "BillingChanged" => Permissions.BillingRead,
        "KitchenChanged" => Permissions.KotRead,
        OrderRealtimeContract.EventName => Permissions.OrdersRead,
        _ => Permissions.TablesRead
    };

    public async Task SendAsync(Guid tenant,Guid outlet,IReadOnlyList<string> events)
    {
        using var deadline=new CancellationTokenSource(TimeSpan.FromSeconds(8));
        // One person often has several screens open; their access is the same for all of them within this delivery.
        var grantsBySession=new Dictionary<(Guid User,string? Pin),IReadOnlyCollection<string>?>();
        try
        {
            foreach(var entry in subscriptions.ForOutlet(tenant,outlet))
            {
                if(deadline.IsCancellationRequested) break;
                if(!subscriptions.IsCurrent(entry)) continue;
                try
                {
                    if(!grantsBySession.TryGetValue((entry.User,entry.PinSession),out var grants))
                        grantsBySession[(entry.User,entry.PinSession)]=grants=await access.GrantsAsync(entry.User,tenant,outlet,deadline.Token,entry.PinSession);
                    foreach(var eventName in events)
                    {
                        if(!LiveTableSubscriptionAccess.Allows(grants,PermissionFor(eventName))) continue;
                        if(!subscriptions.IsCurrent(entry)) break;
                        // No group broadcast or sensitive payload. One failed recipient
                        // must not prevent delivery to the remaining authorized clients.
                        await hub.Clients.Client(entry.ConnectionId).SendAsync(eventName,deadline.Token);
                    }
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
