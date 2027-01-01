using HospitalityOS.Api.Realtime;
using Microsoft.Extensions.Configuration;
using Xunit;
public sealed class OrderRealtimeContractTests
{
    [Theory]
    [InlineData(null,null,false)]
    [InlineData("true",null,false)]
    [InlineData(null,"true",false)]
    [InlineData("false","true",false)]
    [InlineData("true","false",false)]
    [InlineData("true","invalid",false)]
    [InlineData("TRUE","true",true)]
    public void RequiresBothFlags(string? orders,string? realtime,bool expected)
    {
        var config=new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?>{
            ["Orders:Enabled"]=orders,["Realtime:OrdersEnabled"]=realtime
        }).Build();
        Assert.Equal(expected,OrderRealtimeContract.Enabled(config));
        Assert.Equal("OrdersChanged",OrderRealtimeContract.EventName);
    }
    [Fact]
    public void ReturningToScopeDoesNotRestoreOldSubscription()
    {
        var registry=new LiveTableSubscriptions();
        var a=new LiveTableSubscription("connection",Guid.NewGuid(),Guid.NewGuid(),Guid.NewGuid());
        registry.Set(a);
        registry.Set(a with {Outlet=Guid.NewGuid()});
        var returned=a with {};
        registry.Set(returned);
        Assert.False(registry.IsCurrent(a));
        Assert.True(registry.IsCurrent(returned));
        Assert.Empty(registry.ForOutlet(a.Tenant,Guid.NewGuid()));
        registry.Remove(a.ConnectionId);
        Assert.False(registry.IsCurrent(returned));
    }
}
