namespace HospitalityOS.Application.Abstractions.Channels;

/// <summary>
/// Talks to one aggregator or middleware. The live Swiggy and Zomato adapters are not wired yet:
/// open question 8 still needs a provider choice and commercial access. The simulated adapter
/// records accept, reject and ready-for-pickup so the queue can be exercised without credentials.
/// </summary>
public interface IChannelAdapter
{
    string AdapterName { get; }
    Task SyncAsync(Guid tenant, Guid outlet, Guid channelOrderId, string action, CancellationToken ct);
}

public sealed record ChannelSyncResult(bool Succeeded, string Detail);
