namespace HospitalityOS.Application.Abstractions.Tenancy;

/// <summary>A guest order waiting for staff.</summary>
/// <param name="TableLabel">Where the guests sit now. It changes if staff moved them after they ordered.</param>
/// <param name="SessionId">The visit the order belongs to, or null when the table was free.</param>
/// <param name="Problem">Why it cannot be accepted now, or null when it can.</param>
public sealed record WaitingGuestOrder(Guid Id, Guid? TableId, string TableLabel, Guid? SessionId, decimal Subtotal,
    DateTimeOffset CreatedAt, DateTimeOffset ExpiresAt, string? Problem, IReadOnlyList<GuestOrderLineView> Lines);

/// <param name="Enabled">Whether guests can order from QR codes at this outlet.</param>
public sealed record GuestOrderDesk(bool Enabled, IReadOnlyList<WaitingGuestOrder> Orders);

/// <summary>Result of accepting or declining. <see cref="SessionId"/> is the visit an accepted order joined.</summary>
public sealed record GuestDecisionResult(int StatusCode, Guid? SessionId = null, string? Error = null, string? Code = null);

/// <summary>Guest orders from table QR codes, as staff handle them.</summary>
public interface IGuestOrderDeskRepository
{
    /// <summary>Orders still waiting, oldest first.</summary>
    Task<GuestOrderDesk> WaitingAsync(Guid tenant, Guid outlet, Guid actor, CancellationToken ct);

    /// <summary>
    /// Sends the order to the kitchen and marks it accepted in one transaction. A free table is opened.
    /// Accepting an order that is already accepted answers 200 and sends nothing more, whoever asks.
    /// </summary>
    Task<GuestDecisionResult> AcceptAsync(Guid tenant, Guid outlet, Guid actor, Guid request, bool print, CancellationToken ct);

    /// <summary>Declines the order with a reason the guest sees.</summary>
    Task<GuestDecisionResult> DeclineAsync(Guid tenant, Guid outlet, Guid actor, Guid request, string reason, CancellationToken ct);
}

public static class GuestDecisionRules
{
    public const int MaxReasonLength = 300;

    /// <summary>Returns the reason as it will be shown to the guest, or null when it cannot be used.</summary>
    public static string? Reason(string? text) =>
        text?.Trim() is { Length: > 0 and <= MaxReasonLength } reason && !reason.Any(char.IsControl) ? reason : null;

    /// <summary>Words for why an order can only be declined.</summary>
    public static string Problem(string code) => code switch
    {
        "visit_ended" => "The guests' visit has ended since they ordered.",
        "table_removed" => "This table no longer exists.",
        "bill_issued" => "The bill for this table is already printed.",
        "table_unavailable" => "This table is not ready for guests. Mark it ready first, or decline the order.",
        _ => "This order cannot be accepted."
    };

    /// <summary>Why an order that is no longer waiting cannot be decided.</summary>
    public static GuestDecisionResult AlreadyDecided(string status) => status switch
    {
        "accepted" => new(409, Error: "This order was already accepted.", Code: "already_accepted"),
        "declined" => new(409, Error: "This order was already declined.", Code: "already_declined"),
        _ => new(409, Error: "This order waited too long and has expired. Ask the guests to order again.", Code: "expired")
    };
}
