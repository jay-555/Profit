using System.Collections.Concurrent;
namespace HospitalityOS.Api.Realtime;

public sealed record LiveTableSubscription(string ConnectionId, Guid User, Guid Tenant, Guid Outlet, string? PinSession=null);
public sealed class LiveTableSubscriptions
{
    private readonly ConcurrentDictionary<string,LiveTableSubscription> entries=new();
    public void Set(LiveTableSubscription entry)=>entries[entry.ConnectionId]=entry;
    public void Remove(string id)=>entries.TryRemove(id,out _);
    public bool IsCurrent(LiveTableSubscription entry)=>entries.TryGetValue(entry.ConnectionId,out var current)&&ReferenceEquals(current,entry);
    public bool Any=>!entries.IsEmpty;
    public LiveTableSubscription[] ForTenant(Guid tenant)=>entries.Values.Where(x=>x.Tenant==tenant).ToArray();
    public LiveTableSubscription[] ForOutlet(Guid tenant,Guid outlet)=>entries.Values.Where(x=>x.Tenant==tenant&&x.Outlet==outlet).ToArray();
}
