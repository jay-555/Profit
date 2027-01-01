namespace HospitalityOS.Application.Billing;

/// <summary>
/// A free bill for a whole visit: no charge, no tax, no payment. Either the visit has no bill yet (RequestId and
/// ExpectedRevision say which amount staff saw), or BillId names the printed and unpaid bill it takes the place of.
/// ApprovedBy is set only by the server, after it checked a manager's employee id and PIN.
/// </summary>
public sealed record ComplimentaryRequest(Guid OperationId, string ReasonCode, string? Note = null,
    Guid? RequestId = null, string? ExpectedRevision = null, Guid? BillId = null, Guid? ApprovedBy = null);

/// <summary>The free bill and the settle that closed the visit's orders. Both are saved, or neither is.</summary>
public sealed record ComplimentaryBill(SessionInvoice Bill, SessionSettlement Settlement);

public interface IComplimentaryBills
{
    Task<BillingResult<ComplimentaryBill>> MakeComplimentaryAsync(BillingScope scope, Guid sessionId, ComplimentaryRequest request, CancellationToken ct);
}

public static class ComplimentaryRules
{
    public const int MaxNote = 100;

    /// <summary>The reasons staff choose from, with the words kept on the bill and in the reports.</summary>
    public static readonly IReadOnlyDictionary<string, string> Reasons = new Dictionary<string, string>(StringComparer.Ordinal)
    {
        ["guest_complaint"] = "Guest complaint", ["long_wait"] = "Long wait", ["owner_guest"] = "Owner's guest",
        ["staff_meal"] = "Staff meal", ["promotion"] = "Promotion", ["other"] = "Other"
    };

    public static bool Valid(ComplimentaryRequest? r) =>
        r is not null && r.OperationId != Guid.Empty && r.ReasonCode is not null && Reasons.ContainsKey(r.ReasonCode)
        && r.Note is null or { Length: <= MaxNote } && r?.Note?.Any(char.IsControl) != true
        && (r!.ReasonCode != "other" || !string.IsNullOrWhiteSpace(r.Note))
        && (r.BillId is { } bill
            ? bill != Guid.Empty && r.RequestId is null && r.ExpectedRevision is null
            : r.RequestId is { } request && request != Guid.Empty
                && r.ExpectedRevision is { Length: 64 } revision && revision.All(char.IsAsciiHexDigitUpper));

    public static string Words(string reasonCode, string? note)
    {
        var reason = Reasons.GetValueOrDefault(reasonCode, reasonCode);
        return string.IsNullOrWhiteSpace(note) ? reason : reasonCode == "other" ? note.Trim() : reason + ": " + note.Trim();
    }
}
