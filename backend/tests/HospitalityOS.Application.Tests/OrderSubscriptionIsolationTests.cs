using HospitalityOS.Api.Realtime;
using Xunit;
public sealed class OrderSubscriptionIsolationTests
{
    [Fact]
    public void RecipientsRequireBothTenantAndOutlet()
    {
        var registry=new LiveTableSubscriptions();
        var tenant=Guid.NewGuid();var outlet=Guid.NewGuid();
        var a=new LiveTableSubscription("a",Guid.NewGuid(),tenant,outlet);
        var b=a with {ConnectionId="b",User=Guid.NewGuid()};
        registry.Set(a);registry.Set(b);
        registry.Set(a with {ConnectionId="foreign-tenant",Tenant=Guid.NewGuid()});
        registry.Set(a with {ConnectionId="foreign-outlet",Outlet=Guid.NewGuid()});
        Assert.Equal(new[]{"a","b"},registry.ForOutlet(tenant,outlet).Select(x=>x.ConnectionId).OrderBy(x=>x).ToArray());
        registry.Remove("a");
        Assert.False(registry.IsCurrent(a));
        Assert.Same(b,Assert.Single(registry.ForOutlet(tenant,outlet)));
    }
    [Fact]
    public void ReplacedConnectionCannotReuseCapturedRecipient()
    {
        var registry=new LiveTableSubscriptions();
        var a=new LiveTableSubscription("a",Guid.NewGuid(),Guid.NewGuid(),Guid.NewGuid());
        registry.Set(a);
        var captured=Assert.Single(registry.ForOutlet(a.Tenant,a.Outlet));
        registry.Set(a with {User=Guid.NewGuid()});
        Assert.False(registry.IsCurrent(captured));
    }
}
