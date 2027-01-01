namespace HospitalityOS.Application.Abstractions.Tenancy;

/// <summary>
/// One new dish on the device's cart. <see cref="LineId"/> becomes the order item id, so a retried send keeps the same ids.
/// <see cref="UnitPrice"/> is the price staff typed for an open price dish, before add-ons; it is ignored on every other dish.
/// An open item has no menu dish: <see cref="OpenItemName"/>, <see cref="UnitPrice"/> and <see cref="StationId"/> are required,
/// and <see cref="MenuItemId"/> is empty.
/// </summary>
public sealed record SendRoundLine(Guid LineId,Guid MenuItemId,Guid? VariantId,IReadOnlyList<Guid> ModifierOptionIds,int Quantity,string? Notes,decimal? UnitPrice=null,string? OpenItemName=null,Guid? StationId=null);

/// <summary>Everything a device sends when staff tap KOT or KOT &amp; Print. <see cref="RoundId"/> is made on the device and is the retry key.</summary>
public sealed record SendRoundRequest(Guid RoundId,IReadOnlyList<SendRoundLine> Lines,decimal? ExpectedSubtotal,bool Print);

public sealed record TicketLine(Guid ItemId,Guid MenuItemId,Guid? VariantId,string ItemName,string? VariantName,int Quantity,string? Notes,IReadOnlyList<string> Modifiers,IReadOnlyList<Guid> ModifierOptionIds,decimal LineTotal,string KitchenStatus);

/// <summary>A dish (or part of its quantity) cancelled after the KOT was sent. <see cref="Outcome"/> is no_charge or charge.</summary>
public sealed record TicketCancellation(Guid ItemId,string ItemName,int Quantity,string ReasonCode,string? Note,string Outcome,string KitchenStatus,DateTimeOffset At,Guid RequestedBy);

/// <summary>
/// Print history of one kitchen ticket. <see cref="Jobs"/> counts every slip queued for it, so anything above 1 means the slip was
/// reprinted and the slip itself is marked REPRINT.
/// </summary>
public sealed record TicketPrint(Guid TicketId,int Jobs,string LastStatus,DateTimeOffset LastAt);

/// <summary>One send. <see cref="KotNumber"/> counts sends on this table from 1.</summary>
public sealed record TicketRound(Guid OrderId,int KotNumber,string Status,Guid SentBy,DateTimeOffset? SentAt,IReadOnlyList<TicketLine> Lines,IReadOnlyList<KotTicket> KitchenTickets,IReadOnlyList<TicketCancellation> Cancellations,IReadOnlyList<TicketPrint> Prints);

/// <summary>The table ticket: every sent round on a session, newest last. Old-screen drafts are counted but not listed.</summary>
public sealed record DiningTicket(Guid SessionId,bool SessionOpen,bool BillIssued,long TicketVersion,decimal Subtotal,int UnsentDraftCount,IReadOnlyList<TicketRound> Rounds,Guid? WaiterMemberId=null,string? WaiterName=null,Guid? AreaId=null,long? BillTotalMinor=null,string? BillingMode=null);

public sealed record TicketResult(int StatusCode,DiningTicket? Ticket=null,string? Error=null);

/// <summary>
/// Result of a send. <see cref="Code"/> names a refusal the screen can act on:
/// invalid_round, round_conflict, price_changed, price_required, item_unavailable, not_on_sale, no_station, session_closed, bill_issued.
/// </summary>
public sealed record SendRoundResult(int StatusCode,DiningTicket? Ticket=null,string? Error=null,string? Code=null,bool Replayed=false);

/// <summary>
/// Cancels some or all of one sent item. <see cref="ApprovedBy"/> is set only by the server after it has checked a
/// manager's PIN; it is never read from the request body.
/// </summary>
public sealed record CancelItemRequest(Guid OperationId,int Quantity,string ReasonCode,string? Note,string Outcome,Guid? ApprovedBy);

/// <summary>
/// Result of a cancel. <see cref="Code"/> names a refusal the screen can act on: invalid_cancel, approval_required,
/// approval_invalid, already_cancelled, not_cancellable, operation_conflict, session_closed, bill_issued.
/// </summary>
public sealed record CancelItemResult(int StatusCode,DiningTicket? Ticket=null,string? Error=null,string? Code=null,bool Replayed=false);

public sealed record ReprintResult(int StatusCode,DiningTicket? Ticket=null,string? Error=null,string? Code=null,bool Replayed=false);

public sealed record PastOpenItem(string Name,decimal Price);

public interface IDiningTicketRepository
{
    /// <summary>Open items used before at this outlet, newest first, one per name with the price last charged.</summary>
    Task<IReadOnlyList<PastOpenItem>> ListOpenItemsAsync(Guid tenant,Guid outlet,Guid actor,CancellationToken ct)
        => Task.FromResult<IReadOnlyList<PastOpenItem>>([]);
    /// <summary>Queues another slip for a kitchen ticket. A retry with the same operation id queues nothing more.</summary>
    Task<ReprintResult> ReprintAsync(Guid tenant,Guid outlet,Guid actor,Guid ticket,Guid operationId,CancellationToken ct);
    Task<CancelItemResult> CancelItemAsync(Guid tenant,Guid outlet,Guid actor,Guid item,CancelItemRequest request,CancellationToken ct);
    Task<SendRoundResult> SendRoundAsync(Guid tenant,Guid outlet,Guid actor,Guid session,SendRoundRequest request,CancellationToken ct);
    /// <summary>Sends one older unsent round (a draft from the previous screens) to the kitchen.</summary>
    Task<SendRoundResult> SendDraftAsync(Guid tenant,Guid outlet,Guid actor,Guid session,Guid order,bool print,CancellationToken ct);
    /// <summary>First KOT on a table: opens the table if it is free (1 guest) and sends the round in one transaction.</summary>
    Task<SendRoundResult> OpenAndSendRoundAsync(Guid tenant,Guid outlet,Guid actor,Guid table,SendRoundRequest request,CancellationToken ct);
    Task<TicketResult> SetGuestsAsync(Guid tenant,Guid outlet,Guid actor,Guid session,int guests,CancellationToken ct);
    /// <summary>Names, changes or clears the waiter on a running table. Null clears the assignment.</summary>
    Task<TicketResult> SetWaiterAsync(Guid tenant,Guid outlet,Guid actor,Guid session,Guid? waiterMemberId,CancellationToken ct)
        => Task.FromResult(new TicketResult(503,Error:"Waiter assignment is not available."));
    Task<IReadOnlyList<FloorWaiter>> ListWaitersAsync(Guid tenant,Guid outlet,Guid actor,CancellationToken ct)
        => Task.FromResult<IReadOnlyList<FloorWaiter>>([]);
    Task<TicketResult> TicketAsync(Guid tenant,Guid outlet,Guid actor,Guid session,CancellationToken ct);
}

public static class CancelRules
{
    public static readonly IReadOnlyList<string> Reasons=["changed_mind","wrong_item","out_of_stock","long_wait","quality_issue","other"];

    /// <summary>Returns why the request is malformed, or null when it can be processed.</summary>
    public static string? Problem(CancelItemRequest? request)
    {
        if(request is null || request.OperationId==Guid.Empty) return "A cancel id is required.";
        if(request.Quantity is < 1 or > 99) return "Quantity must be 1 to 99.";
        if(!Reasons.Contains(request.ReasonCode)) return "Choose a reason.";
        if(request.Note is { Length: > 500 }) return "The note can be at most 500 characters.";
        if(request.ReasonCode=="other" && string.IsNullOrWhiteSpace(request.Note)) return "Write a short note for the reason Other.";
        if(request.Outcome is not ("no_charge" or "charge")) return "Choose whether the guest is charged.";
        return null;
    }

    /// <summary>Before cooking starts anyone who can edit orders may cancel; after that a manager must approve, and may choose to charge.</summary>
    public static bool NeedsManager(string kitchenStatus) => kitchenStatus!="queued";
}

/// <summary>The price staff type for an open price dish.</summary>
public static class OpenPriceRules
{
    public const decimal Max=9999999.99m;
    public static bool Valid(decimal? price) => price is { } p && p>0 && p<=Max && decimal.Round(p,2)==p;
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
            if(IsOpenItem(line))
            {
                if(line.MenuItemId!=Guid.Empty || line.VariantId is not null) return "An open item is not a menu dish.";
                if(string.IsNullOrWhiteSpace(line.OpenItemName) || line.OpenItemName.Trim().Length is < 1 or > 200) return "Enter a name for the open item, up to 200 characters.";
                if(line.StationId is null || line.StationId==Guid.Empty) return "Choose a kitchen station for the open item.";
                if(!OpenPriceRules.Valid(line.UnitPrice)) return "Enter a price above zero for the open item.";
                if(line.ModifierOptionIds is { Count: > 0 }) return "An open item has no add-ons.";
            }
            else if(line.MenuItemId==Guid.Empty || line.VariantId==Guid.Empty) return "Each item needs a dish and, if chosen, a valid size.";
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
            string.Join(",",l.ModifierOptionIds.OrderBy(x=>x).Select(x=>x.ToString("N"))),
            Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(l.OpenItemName?.Trim()??"")),
            l.StationId?.ToString("N")??"-")));

    /// <summary>
    /// Keeps the typed price only on open price dishes, so the menu always prices every other dish. Returns false when an
    /// open price dish has no usable price.
    /// </summary>
    public static bool TryApplyOpenPrices(IReadOnlyList<SendRoundLine> lines,IReadOnlySet<Guid> openPriceDishes,out IReadOnlyList<SendRoundLine> priced)
    {
        priced=lines.Select(l=>IsOpenItem(l) || openPriceDishes.Contains(l.MenuItemId)?l:l with {UnitPrice=null}).ToArray();
        return priced.All(l=>IsOpenItem(l) ? OpenPriceRules.Valid(l.UnitPrice) : !openPriceDishes.Contains(l.MenuItemId) || OpenPriceRules.Valid(l.UnitPrice));
    }

    /// <summary>True when this line is a one-off item with a custom name, not a catalog dish.</summary>
    public static bool IsOpenItem(SendRoundLine line) => !string.IsNullOrWhiteSpace(line.OpenItemName) || line.StationId is not null;

    /// <summary>The same round and station always give the same print operation, so a retried send never queues a second slip.</summary>
    public static Guid PrintOperationId(Guid roundId,Guid stationId)
    {
        var hash=System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes($"kot-print:{roundId:N}:{stationId:N}"));
        return new Guid(hash.AsSpan(0,16));
    }

    /// <summary>Kitchen status shown for a line: not_sent until a KOT exists, then the KOT's own status.</summary>
    public static string KitchenStatus(string? ticketStatus) => ticketStatus ?? "not_sent";
}

/// <summary>Checks a staff member's employee id and PIN so a manager can approve a cancel on someone else's device.</summary>
public interface IApprovalPinVerifier
{
    /// <summary>Returns the approver's user id, or null when the id or PIN is wrong or the PIN is locked.</summary>
    Task<Guid?> VerifyAsync(Guid tenant,string employeeId,string pin,CancellationToken ct);
}
