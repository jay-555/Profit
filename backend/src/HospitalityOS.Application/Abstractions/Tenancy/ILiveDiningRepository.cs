namespace HospitalityOS.Application.Abstractions.Tenancy;
public sealed record LiveTableDto(Guid TableId, Guid AreaId, string AreaName, string Label, int Seats, string Status, long Version, Guid? SessionId, int? GuestCount, bool OrderSeatingEnabled = false, Guid? WaiterMemberId = null, string? WaiterName = null);
/// <summary>An open or just-opened takeaway order: a dining session with no table, called out by its token.</summary>
public sealed record TakeawayDto(Guid SessionId, int TokenNumber, DateOnly ServiceDate, DateTimeOffset OpenedAt, string? CustomerName);
public sealed record TakeawayResult(int StatusCode, string? Error = null, TakeawayDto? Takeaway = null, bool Replayed = false);
/// <summary>An open or just-opened delivery order: a dining session with no table, a daily number, customer and address.</summary>
public sealed record DeliveryDto(Guid SessionId, int TokenNumber, DateOnly ServiceDate, DateTimeOffset OpenedAt, string? CustomerName, string? CustomerPhone, string? Address);
public sealed record DeliveryResult(int StatusCode, string? Error = null, DeliveryDto? Delivery = null, bool Replayed = false);
public sealed record LiveTableResult(int StatusCode, string? Error = null, ScopedOpeningReceipt? Receipt = null, bool Replayed = false);
public sealed record ScopedOpeningReceipt(Guid OperationId, Guid TableId, Guid SessionId, long Version);
public sealed record DiningCustomerInput(string? Phone, string? Name);
/// <summary>A known customer. Visits counts the table and takeaway sessions they were linked to in this restaurant.</summary>
public sealed record DiningCustomerMatch(string? Name, int Visits = 0, DateTimeOffset? LastVisitAt = null,
    IReadOnlyList<DiningCustomerTag>? Tags = null, string? AllergyNote = null);
/// <summary>A customer's tag as the ticket shows it. Empty when the CRM tags update is not applied yet.</summary>
public sealed record DiningCustomerTag(string Name, string Kind);
public sealed record SessionCustomerResult(bool SessionExists, DiningCustomerInput? Customer,
    IReadOnlyList<DiningCustomerTag>? Tags = null, string? AllergyNote = null, bool? MarketingConsent = null, CustomerBusiness? Business = null)
{
    /// <summary>Two reads are equal when they show the same customer, tags and note, so tags compare by content.</summary>
    public bool Equals(SessionCustomerResult? other) => other is not null && SessionExists == other.SessionExists
        && Equals(Customer, other.Customer) && AllergyNote == other.AllergyNote && MarketingConsent == other.MarketingConsent && Business == other.Business
        && (Tags ?? []).SequenceEqual(other.Tags ?? []);
    public override int GetHashCode() => HashCode.Combine(SessionExists, Customer, AllergyNote, (Tags ?? []).Count);
}
public enum LiveTableAction { Open, Close, Ready }
public interface ILiveDiningRepository
{
    Task<IReadOnlyList<LiveTableDto>> ReadAsync(Guid tenant, Guid outlet, Guid actor, CancellationToken ct);
    Task<LiveTableResult> MergeAsync(Guid tenant, Guid outlet, Guid actor, Guid source, Guid destination, long sourceVersion, long destinationVersion, CancellationToken ct);
    Task<LiveTableResult> ReleaseAsync(Guid tenant, Guid outlet, Guid actor, Guid table, long version, CancellationToken ct);
    Task<LiveTableResult> TransferAsync(Guid tenant, Guid outlet, Guid actor, Guid source, Guid destination, long sourceVersion, long destinationVersion, CancellationToken ct);
    Task<LiveTableResult> ChangeAsync(Guid tenant, Guid outlet, Guid actor, Guid table, LiveTableAction action, long version, int? guests, CancellationToken ct, DiningCustomerInput? customer = null, Guid? waiterMemberId = null);
    Task<LiveTableResult> OpenOrderSessionAsync(Guid tenant, Guid outlet, Guid actor, Guid table, long version, int guests, DiningCustomerInput? customer, Guid operationId, CancellationToken ct)
        => Task.FromException<LiveTableResult>(new LiveDiningAccessException());
    // Default denies so existing adapters cannot accidentally authorize the new operation.
    Task<LiveTableResult> OpenScopedSessionAsync(Guid tenant, Guid outlet, Guid actor, Guid table, long version, int? guests, DiningCustomerInput? customer, CancellationToken ct, Guid? operationId = null)
        => Task.FromException<LiveTableResult>(new LiveDiningAccessException());
    Task<DiningCustomerMatch?> FindScopedCustomerAsync(Guid tenant, Guid outlet, Guid actor, string phone, CancellationToken ct)
        => Task.FromException<DiningCustomerMatch?>(new LiveDiningAccessException());
    Task<DiningCustomerMatch?> FindCustomerAsync(Guid tenant, Guid outlet, Guid actor, string phone, CancellationToken ct);
    /// <summary>Records the linked customer's marketing consent from the ticket.</summary>
    Task<LiveTableResult> SetSessionCustomerBusinessAsync(Guid tenant, Guid outlet, Guid actor, Guid session, CustomerBusiness business, CancellationToken ct)
        => Task.FromException<LiveTableResult>(new LiveDiningUnavailableException());
    Task<LiveTableResult> SetSessionCustomerConsentAsync(Guid tenant, Guid outlet, Guid actor, Guid session, bool consent, CancellationToken ct)
        => Task.FromException<LiveTableResult>(new LiveDiningUnavailableException());
    Task<SessionCustomerResult> ReadScopedSessionCustomerAsync(Guid tenant, Guid outlet, Guid actor, Guid session, CancellationToken ct)
        => Task.FromException<SessionCustomerResult>(new LiveDiningAccessException());
    Task<SessionCustomerResult> ReadSessionCustomerAsync(Guid tenant, Guid outlet, Guid actor, Guid session, CancellationToken ct)
        => Task.FromException<SessionCustomerResult>(new LiveDiningAccessException());
    /// <summary>Links, or replaces, the customer of an open session. Refused once the session has a bill.</summary>
    Task<LiveTableResult> AttachCustomerAsync(Guid tenant, Guid outlet, Guid actor, Guid session, DiningCustomerInput customer, CancellationToken ct);
    /// <summary>Removes the customer from an open session. Refused once the session has a bill.</summary>
    Task<LiveTableResult> DetachCustomerAsync(Guid tenant, Guid outlet, Guid actor, Guid session, CancellationToken ct)
        => Task.FromException<LiveTableResult>(new LiveDiningUnavailableException());
    /// <summary>The outlet's customer rule: one of <see cref="CustomerCapture"/>.</summary>
    Task<string> ReadCustomerCaptureAsync(Guid tenant, Guid outlet, Guid actor, CancellationToken ct)
        => Task.FromException<string>(new LiveDiningUnavailableException());
    Task<LiveTableResult> SaveCustomerCaptureAsync(Guid tenant, Guid outlet, Guid actor, string mode, CancellationToken ct)
        => Task.FromException<LiveTableResult>(new LiveDiningUnavailableException());
    // Takeaway defaults report the feature as unavailable so adapters without takeaway support fail closed.
    Task<TakeawayResult> OpenTakeawayAsync(Guid tenant, Guid outlet, Guid actor, Guid operationId, DiningCustomerInput? customer, CancellationToken ct)
        => Task.FromException<TakeawayResult>(new LiveDiningUnavailableException());
    Task<IReadOnlyList<TakeawayDto>> ReadTakeawaysAsync(Guid tenant, Guid outlet, Guid actor, CancellationToken ct)
        => Task.FromException<IReadOnlyList<TakeawayDto>>(new LiveDiningUnavailableException());
    Task<TakeawayResult> CloseTakeawayAsync(Guid tenant, Guid outlet, Guid actor, Guid session, CancellationToken ct)
        => Task.FromException<TakeawayResult>(new LiveDiningUnavailableException());
    Task<DeliveryResult> OpenDeliveryAsync(Guid tenant, Guid outlet, Guid actor, Guid operationId, DiningCustomerInput? customer, string? address, CancellationToken ct)
        => Task.FromException<DeliveryResult>(new LiveDiningUnavailableException());
    /// <summary>Opens a delivery visit for an accepted aggregator order. Staff who can take orders may do this.</summary>
    Task<DeliveryResult> OpenChannelDeliveryAsync(Guid tenant, Guid outlet, Guid actor, Guid operationId, DiningCustomerInput? customer, string? address, CancellationToken ct)
        => Task.FromException<DeliveryResult>(new LiveDiningUnavailableException());
    Task<IReadOnlyList<DeliveryDto>> ReadDeliveriesAsync(Guid tenant, Guid outlet, Guid actor, CancellationToken ct)
        => Task.FromException<IReadOnlyList<DeliveryDto>>(new LiveDiningUnavailableException());
    Task<DeliveryResult> CloseDeliveryAsync(Guid tenant, Guid outlet, Guid actor, Guid session, CancellationToken ct)
        => Task.FromException<DeliveryResult>(new LiveDiningUnavailableException());
    Task<DeliveryResult> SaveDeliveryAddressAsync(Guid tenant, Guid outlet, Guid actor, Guid session, string? address, CancellationToken ct)
        => Task.FromException<DeliveryResult>(new LiveDiningUnavailableException());
}
/// <summary>Per outlet: hide the Customer button, show it, or require a customer before the bill. Never blocks a KOT.</summary>
public static class CustomerCapture
{
    public const string Off = "off";
    public const string Optional = "optional";
    public const string RequiredBeforeBill = "required_before_bill";
    public static bool IsValid(string? mode) => mode is Off or Optional or RequiredBeforeBill;
}
public sealed class LiveDiningUnavailableException : Exception { }
public sealed class LiveDiningAccessException : Exception { }
public static class LiveDiningRules
{
    public static string? Next(string status, LiveTableAction action, bool hasSession) => (status, action, hasSession) switch
    {
        ("available", LiveTableAction.Open, false) => "occupied",
        // Closing a paid visit frees the table for the next guests at once.
        ("occupied", LiveTableAction.Close, true) => "available",
        ("cleaning", LiveTableAction.Ready, false) => "available",
        _ => null
    };
}
