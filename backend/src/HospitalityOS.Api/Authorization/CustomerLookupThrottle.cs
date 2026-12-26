using System.Threading.RateLimiting;

namespace HospitalityOS.Api.Authorization;

// Per authenticated actor, across tenant/outlet switches. No phone/IP keys or request data stored.
// Bounded sliding-window partitions are disposed by the DI container.
public sealed class CustomerLookupThrottle : IDisposable
{
    private readonly PartitionedRateLimiter<Guid> limiter=PartitionedRateLimiter.Create<Guid,Guid>(
        actor=>RateLimitPartition.GetSlidingWindowLimiter(actor,_=>new SlidingWindowRateLimiterOptions
        {
            PermitLimit=20, Window=TimeSpan.FromMinutes(1), SegmentsPerWindow=6,
            QueueLimit=0, AutoReplenishment=true
        }));
    public bool TryAcquire(Guid actor)
    {
        if(actor==Guid.Empty)return false;
        using var lease=limiter.AttemptAcquire(actor);
        return lease.IsAcquired;
    }
    public void Dispose()=>limiter.Dispose();
}
