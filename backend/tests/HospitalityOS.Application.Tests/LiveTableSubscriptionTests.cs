using HospitalityOS.Api.Realtime;
using Xunit;
public class LiveTableSubscriptionTests
{
    [Fact]
    public void ScopeSwitchInvalidatesSnapshotAndDisconnectRemovesEntry()
    {
        var registry=new LiveTableSubscriptions();
        var a=new LiveTableSubscription("connection",Guid.NewGuid(),Guid.NewGuid(),Guid.NewGuid());
        registry.Set(a);
        Assert.Single(registry.ForOutlet(a.Tenant,a.Outlet));
        Assert.Empty(registry.ForOutlet(Guid.NewGuid(),a.Outlet));
        var b=a with { Outlet=Guid.NewGuid() };
        registry.Set(b);
        Assert.False(registry.IsCurrent(a));
        Assert.Empty(registry.ForOutlet(a.Tenant,a.Outlet));
        Assert.True(registry.IsCurrent(b));
        registry.Remove(b.ConnectionId);
        Assert.False(registry.IsCurrent(b));
    }
}
