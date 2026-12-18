using HospitalityOS.Api.Authorization;
using Xunit;

public sealed class CustomerLookupThrottleTests
{
    [Fact]
    public void LimitsRepeatedActorLookupsAndSeparatesActors()
    {
        using var limiter=new CustomerLookupThrottle();
        var actor=Guid.NewGuid();
        for(var i=0;i<20;i++)Assert.True(limiter.TryAcquire(actor));
        Assert.False(limiter.TryAcquire(actor));
        Assert.True(limiter.TryAcquire(Guid.NewGuid()));
        Assert.False(limiter.TryAcquire(Guid.Empty));
    }
}
