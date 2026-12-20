namespace HospitalityOS.Application.Abstractions.Tenancy;

/// <summary>One new dish on the device's cart. <see cref="LineId"/> becomes the order item id, so a retried send keeps the same ids.</summary>
public sealed record SendRoundLine(Guid LineId,Guid MenuItemId,Guid? VariantId,IReadOnlyList<Guid> ModifierOptionIds,int Quantity,string? Notes);

/// <summary>Everything a device sends when staff tap KOT or KOT &amp; Print. <see cref="RoundId"/> is made on the device and is the retry key.</summary>
public sealed record SendRoundRequest(Guid RoundId,IReadOnlyList<SendRoundLine> Lines,decimal? ExpectedSubtotal,bool Print);

public sealed record TicketLine(Guid ItemId,Guid MenuItemId,Guid? VariantId,string ItemName,string? VariantName,int Quantity,string? Notes,IReadOnlyList<string> Modifiers,IReadOnlyList<Guid> ModifierOptionIds,decimal LineTotal,string KitchenStatus);

/// <summary>One send. <see cref="KotNumber"/> counts sends on this table from 1.</summary>
public sealed record TicketRound(Guid OrderId,int KotNumber,string Status,Guid SentBy,DateTimeOffset? SentAt,IReadOnlyList<TicketLine> Lines,IReadOnlyList<KotTicket> KitchenTickets);

/// <summary>The table ticket: every sent round on a session, newest last. Old-screen drafts are counted but not listed.</summary>
public sealed record DiningTicket(Guid SessionId,bool SessionOpen,bool BillIssued,long TicketVersion,decimal Subtotal,int UnsentDraftCount,IReadOnlyList<TicketRound> Rounds);

public sealed record TicketResult(int StatusCode,DiningTicket? Ticket=null,string? Error=null);

/// <summary>
/// Result of a send. <see cref="Code"/> names a refusal the screen can act on:
/// invalid_round, round_conflict, price_changed, item_unavailable, no_station, session_closed, bill_issued.
/// </summary>
public sealed record SendRoundResult(int StatusCode,DiningTicket? Ticket=null,string? Error=null,string? Code=null,bool Replayed=false);

public interface IDiningTicketRepository
{
    Task<SendRoundResult> SendRoundAsync(Guid tenant,Guid outlet,Guid actor,Guid session,SendRoundRequest request,CancellationToken ct);
    Task<TicketResult> TicketAsync(Guid tenant,Guid outlet,Guid actor,Guid session,CancellationToken ct);
}

public static class SendRoundRules
{
    public const int MaxLines=50;

    /// <summary>Returns why the request is malformed, or null when it can be sent.</summary>
    public static string? Problem(SendRoundRequest? request)
    {
        if(request is null || request.RoundId==Guid.Empty) return "A round id is required.";
        if(request.Lines is null || request.Lines.Count is 0 or >MaxLines) return $"Send between 1 and {MaxLines} items.";
        if(request.ExpectedSubtotal is { } expected && (expected<0 || decimal.Round(expected,2)!=expected)) return "Expected subtotal must be a positive amount with at most two decimals.";
        var ids=new HashSet<Guid>();
        foreach(var line in request.Lines)
        {
            if(line is null || line.LineId==Guid.Empty || !ids.Add(line.LineId)) return "Each item needs its own line id.";
            if(line.MenuItemId==Guid.Empty || line.VariantId==Guid.Empty) return "Each item needs a dish and, if chosen, a valid size.";
            if(!OrderItemRules.Valid(line.Quantity,line.Notes)) return "Quantity must be 1 to 99 and notes at most 500 characters.";
            if(line.ModifierOptionIds is null || !OrderModifierRules.ValidIds(line.ModifierOptionIds)) return "Add-on choices are invalid.";
        }
        return null;
    }

    /// <summary>
    /// A stable description of what was ordered, used to tell a genuine retry from a different request
    /// that reuses the same round id. Order of lines and add-ons does not matter.
    /// </summary>
    public static string Fingerprint(IEnumerable<SendRoundLine> lines) =>
        string.Join("|",lines.OrderBy(l=>l.LineId).Select(l=>string.Join(";",
            l.LineId.ToString("N"),l.MenuItemId.ToString("N"),l.VariantId?.ToString("N")??"-",l.Quantity,
            Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(l.Notes??"")),
            string.Join(",",l.ModifierOptionIds.OrderBy(x=>x).Select(x=>x.ToString("N"))))));

    /// <summary>The same round and station always give the same print operation, so a retried send never queues a second slip.</summary>
    public static Guid PrintOperationId(Guid roundId,Guid stationId)
    {
        var hash=System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes($"kot-print:{roundId:N}:{stationId:N}"));
        return new Guid(hash.AsSpan(0,16));
    }

    /// <summary>Kitchen status shown for a line: not_sent until a KOT exists, then the KOT's own status.</summary>
    public static string KitchenStatus(string? ticketStatus) => ticketStatus ?? "not_sent";
}
