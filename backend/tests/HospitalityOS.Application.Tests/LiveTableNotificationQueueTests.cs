using HospitalityOS.Api.Realtime;
using HospitalityOS.Domain.Constants;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

/// <summary>Live-update notices are queued by the request that made the change and delivered by the background worker.</summary>
public sealed class LiveTableNotificationQueueTests
{
    private static (LiveTableNotifier Notifier, LiveTableNotificationQueue Queue) Build(Dictionary<string,string?> settings)
    {
        var queue=new LiveTableNotificationQueue();
        var configuration=new ConfigurationBuilder().AddInMemoryCollection(settings).Build();
        return (new LiveTableNotifier(null!,new LiveTableSubscriptions(),queue,configuration,NullLogger<LiveTableNotifier>.Instance),queue);
    }

    [Fact]
    public async Task EnabledEventsAreQueuedInOrderWithoutWaitingForDelivery()
    {
        var (notifier,queue)=Build(new(){["Realtime:LiveTablesEnabled"]="true",["Orders:Enabled"]="true",["Kot:Enabled"]="true",["Realtime:KotEnabled"]="true",["Realtime:OrdersEnabled"]="true"});
        var tenant=Guid.NewGuid();var outlet=Guid.NewGuid();
        Assert.True(notifier.AfterCommitAsync(tenant,outlet).IsCompletedSuccessfully);
        await notifier.KitchenAfterCommitAsync(tenant,outlet);
        await notifier.BillingAfterCommitAsync(tenant,outlet);
        var queued=new List<LiveTableNotification>();
        while(queue.Reader.TryRead(out var next)) queued.Add(next);
        Assert.Equal(new[]{"FloorChanged","KitchenChanged","BillingChanged"},queued.Select(x=>x.EventName));
        Assert.All(queued,x=>{Assert.Equal(tenant,x.Tenant);Assert.Equal(outlet,x.Outlet);});
    }

    [Fact]
    public async Task SwitchedOffEventsAreNotQueued()
    {
        var (notifier,queue)=Build(new(){["Realtime:LiveTablesEnabled"]="false",["Kot:Enabled"]="true"});
        await notifier.AfterCommitAsync(Guid.NewGuid(),Guid.NewGuid());
        await notifier.KitchenAfterCommitAsync(Guid.NewGuid(),Guid.NewGuid());
        Assert.False(queue.Reader.TryRead(out _));
    }

    [Fact]
    public void GrantsAllowOnlyTheMatchingReadPermission()
    {
        Assert.False(LiveTableSubscriptionAccess.Allows(null,Permissions.TablesRead));
        Assert.True(LiveTableSubscriptionAccess.Allows([Permissions.KotRead],Permissions.KotRead));
        Assert.False(LiveTableSubscriptionAccess.Allows([Permissions.KotRead],Permissions.BillingRead));
        Assert.True(LiveTableSubscriptionAccess.Allows([Permissions.OrdersRead],null));
        Assert.Equal(Permissions.KotRead,LiveTableNotificationSender.PermissionFor("KitchenChanged"));
        Assert.Equal(Permissions.TablesRead,LiveTableNotificationSender.PermissionFor("FloorChanged"));
    }
}
