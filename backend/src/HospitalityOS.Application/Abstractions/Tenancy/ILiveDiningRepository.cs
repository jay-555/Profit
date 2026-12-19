namespace HospitalityOS.Application.Abstractions.Tenancy;
public sealed record LiveTableDto(Guid TableId, Guid AreaId, string AreaName, string Label, int Seats, string Status, long Version, Guid? SessionId, int? GuestCount, bool OrderSeatingEnabled = false);
public sealed record LiveTableResult(int StatusCode, string? Error = null, ScopedOpeningReceipt? Receipt = null, bool Replayed = false);
public sealed record ScopedOpeningReceipt(Guid OperationId, Guid TableId, Guid SessionId, long Version);
public sealed record DiningCustomerInput(string? Phone, string? Name);
public sealed record DiningCustomerMatch(string? Name);
public sealed record SessionCustomerResult(bool SessionExists, DiningCustomerInput? Customer);
public enum LiveTableAction { Open, Close, Ready }
public interface ILiveDiningRepository
{
    Task<IReadOnlyList<LiveTableDto>> ReadAsync(Guid tenant, Guid outlet, Guid actor, CancellationToken ct);
    Task<LiveTableResult> MergeAsync(Guid tenant, Guid outlet, Guid actor, Guid source, Guid destination, long sourceVersion, long destinationVersion, CancellationToken ct);
    Task<LiveTableResult> ReleaseAsync(Guid tenant, Guid outlet, Guid actor, Guid table, long version, CancellationToken ct);
    Task<LiveTableResult> TransferAsync(Guid tenant, Guid outlet, Guid actor, Guid source, Guid destination, long sourceVersion, long destinationVersion, CancellationToken ct);
    Task<LiveTableResult> ChangeAsync(Guid tenant, Guid outlet, Guid actor, Guid table, LiveTableAction action, long version, int? guests, CancellationToken ct, DiningCustomerInput? customer = null);
    Task<LiveTableResult> OpenOrderSessionAsync(Guid tenant, Guid outlet, Guid actor, Guid table, long version, int guests, DiningCustomerInput? customer, Guid operationId, CancellationToken ct)
        => Task.FromException<LiveTableResult>(new LiveDiningAccessException());
    // Default denies so existing adapters cannot accidentally authorize the new operation.
    Task<LiveTableResult> OpenScopedSessionAsync(Guid tenant, Guid outlet, Guid actor, Guid table, long version, int? guests, DiningCustomerInput? customer, CancellationToken ct, Guid? operationId = null)
        => Task.FromException<LiveTableResult>(new LiveDiningAccessException());
    Task<DiningCustomerMatch?> FindScopedCustomerAsync(Guid tenant, Guid outlet, Guid actor, string phone, CancellationToken ct)
        => Task.FromException<DiningCustomerMatch?>(new LiveDiningAccessException());
    Task<DiningCustomerMatch?> FindCustomerAsync(Guid tenant, Guid outlet, Guid actor, string phone, CancellationToken ct);
    Task<SessionCustomerResult> ReadScopedSessionCustomerAsync(Guid tenant, Guid outlet, Guid actor, Guid session, CancellationToken ct)
        => Task.FromException<SessionCustomerResult>(new LiveDiningAccessException());
    Task<SessionCustomerResult> ReadSessionCustomerAsync(Guid tenant, Guid outlet, Guid actor, Guid session, CancellationToken ct)
        => Task.FromException<SessionCustomerResult>(new LiveDiningAccessException());
    Task<LiveTableResult> AttachCustomerAsync(Guid tenant, Guid outlet, Guid actor, Guid session, DiningCustomerInput customer, CancellationToken ct);
}
public sealed class LiveDiningUnavailableException : Exception { }
public sealed class LiveDiningAccessException : Exception { }
public static class LiveDiningRules
{
    public static string? Next(string status, LiveTableAction action, bool hasSession) => (status, action, hasSession) switch
    {
        ("available", LiveTableAction.Open, false) => "occupied",
        ("occupied", LiveTableAction.Close, true) => "cleaning",
        ("cleaning", LiveTableAction.Ready, false) => "available",
        _ => null
    };
}
