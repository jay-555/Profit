namespace HospitalityOS.Application.Abstractions.Tenancy;
public sealed record OrderHeader(Guid Id, Guid SessionId, string Status, string Currency, long Version);
public sealed record OrderResult(int StatusCode, OrderHeader? Order=null, string? Error=null, string? ConflictCode=null);
public sealed record OrderModifier(Guid Id,string GroupName,string OptionName,decimal UnitPrice,Guid? ModifierOptionId=null);
public sealed record OrderLine(Guid Id,Guid MenuItemId,Guid? VariantId,string ItemName,string? VariantName,string TaxCategory,decimal UnitPrice,int Quantity,string? Notes,IReadOnlyList<OrderModifier> Modifiers)
{
    public decimal LineTotal => Quantity * (UnitPrice + Modifiers.Sum(x=>x.UnitPrice));
}
public sealed record OrderDetails(OrderHeader Order,IReadOnlyList<OrderLine> Items)
{
    public decimal Subtotal => Items.Sum(x=>x.LineTotal);
}
public sealed record OrderPage(IReadOnlyList<OrderHeader> Orders,int Offset,int Limit,bool HasMore,string? BillingMode=null,
    bool UnifiedDispatch=false,bool Consolidated=false);
public sealed record OrderDataResult(int StatusCode,object? Data=null,string? Error=null,string? ConflictCode=null,bool Replayed=false);
public sealed record FirstOrderItem(Guid OperationId, Guid ItemId, Guid MenuItemId, int Quantity, string? Notes,
    Guid? VariantId, Guid[]? ModifierOptionIds, decimal? ExpectedLineTotal);
public sealed record FirstOrderItemReceipt(Guid OrderId, Guid ItemId, long Version);
public sealed record SendOrderRound(Guid OperationId, long? Version, decimal? ExpectedSubtotal, bool CustomerAcknowledged);
public sealed record OrderRoundReceipt(Guid OrderId, long Version, IReadOnlyList<Guid> TicketIds);
public sealed record ActiveBillRow(Guid Id, Guid SessionId, Guid OrderId, string OrderNumber, string? InvoiceNumber,
    string? Tables, string? CustomerName, string Type, string Status, decimal? Amount, string? AmountKind, DateTimeOffset UpdatedAt,
    bool Consolidated, int ReadyCount = 0, int SentCount = 0, string? PickupToken = null, int ServedCount = 0, bool MissingTicket = false, bool PaymentPending = false);
public sealed record ActiveBillPage(IReadOnlyList<ActiveBillRow> Rows, string? NextCursor);
public sealed record OpenBillMatch(Guid SessionId, Guid OrderId, string OrderNumber, string Type, string? Tables, string? CustomerName);
public sealed record VisitContext(Guid SessionId, string Kind, string? PickupToken, int GuestCount, IReadOnlyList<VisitTable> Tables);
public sealed record VisitTable(string AreaName, string Label, int GuestCount);
public sealed record PosTakeawayOpenRequest(Guid OperationId, DiningCustomerInput? Customer);
public sealed record TakeawayOpenReceipt(Guid OperationId, Guid SessionId, string PickupToken);
public sealed record TakeawayMergeRequest(Guid SourceSessionId, Guid TargetSessionId);
public sealed record CouponOffer(string Code, string Kind, long Value, long MinSubtotalMinor);
public enum OrderItemAction { Add, Update, Remove, Customize }
public static class OrderItemRules
{
    public static bool Valid(int quantity,string? notes) => quantity is >=1 and <=99 && (notes?.Length??0)<=500;
}
public sealed record EffectiveSelectionPrice(Guid Id,decimal Price,bool IsAvailable);
/// <summary>What a dish, or one of its sizes, costs at the tables of one area.</summary>
public sealed record AreaDishPrice(Guid AreaId,Guid MenuItemId,Guid? VariantId,decimal Price);
/// <summary>What a dish, or one size of it, costs at this outlet as takeaway or delivery.</summary>
public sealed record OrderTypeDishPrice(string OrderType,Guid MenuItemId,Guid? VariantId,decimal Price);
/// <summary>A dish that cannot be ordered now. ServedAt names its timed menus; null when part of a combo is sold out.</summary>
public sealed record DishNotOnSale(Guid MenuItemId,string? ServedAt);
public sealed record SessionOrderSummary(Guid SessionId,string Currency,long DraftCount,long ConfirmedCount,long CancelledCount,long CompletedCount,decimal DraftSubtotal,decimal ConfirmedSubtotal,long FoodReadyCount=0,bool BillIssued=false,DateTimeOffset? OpenedAt=null,bool PartiallyPaid=false, long SentCount=0, long ServedCount=0, bool MissingTicket=false, decimal? BalanceDue=null, bool PaymentPending=false);
public sealed record OrderAuditEvent(long Version,string EventType,Guid ActorId,string? Reason,DateTimeOffset OccurredAt);
public sealed record OrderAuditPage(IReadOnlyList<OrderAuditEvent> Events,int Offset,int Limit,bool HasMore);
public interface IOrderRepository
{
    Task<OrderDataResult> ActiveBillsAsync(Guid tenant, Guid outlet, Guid actor, string? query, bool paymentDue,
        string? cursor, int limit, CancellationToken ct)
        => Task.FromException<OrderDataResult>(new LiveDiningAccessException());
    Task<OrderDataResult> OpenBillByPhoneAsync(Guid tenant, Guid outlet, Guid actor, string phone, CancellationToken ct)
        => Task.FromException<OrderDataResult>(new LiveDiningAccessException());
    Task<OrderDataResult> VisitContextAsync(Guid tenant, Guid outlet, Guid actor, Guid session, CancellationToken ct)
        => Task.FromException<OrderDataResult>(new LiveDiningAccessException());
    Task<OrderDataResult> OpenTakeawayAsync(Guid tenant, Guid outlet, Guid actor, PosTakeawayOpenRequest request, CancellationToken ct)
        => Task.FromException<OrderDataResult>(new LiveDiningAccessException());
    Task<OrderDataResult> MergeTakeawayAsync(Guid tenant, Guid outlet, Guid actor, TakeawayMergeRequest request, CancellationToken ct)
        => Task.FromException<OrderDataResult>(new LiveDiningAccessException());
    Task<OrderDataResult> ResolveCouponAsync(Guid tenant, Guid outlet, Guid actor, string code, CancellationToken ct)
        => Task.FromException<OrderDataResult>(new LiveDiningAccessException());
    Task<OrderDataResult> SendRoundAsync(Guid tenant, Guid outlet, Guid actor, Guid order, SendOrderRound request, CancellationToken ct)
        => Task.FromException<OrderDataResult>(new LiveDiningAccessException());
    Task<OrderDataResult> AddFirstItemAsync(Guid tenant, Guid outlet, Guid actor, Guid session, FirstOrderItem request, CancellationToken ct)
        => Task.FromException<OrderDataResult>(new LiveDiningAccessException());
    Task<OrderDataResult> EventsAsync(Guid tenant,Guid outlet,Guid actor,Guid order,int offset,int limit,CancellationToken ct);
    Task<OrderDataResult> SessionSummariesAsync(Guid tenant,Guid outlet,Guid actor,IReadOnlyList<Guid> sessions,CancellationToken ct);
    Task<OrderDataResult> EffectivePricesAsync(Guid tenant,Guid outlet,Guid actor,CancellationToken ct);
    Task<OrderDataResult> ValidateModifiersAsync(Guid tenant,Guid outlet,Guid actor,Guid menuItem,IReadOnlyList<Guid> optionIds,CancellationToken ct);
    Task<OrderDataResult> ConfirmAsync(Guid tenant,Guid outlet,Guid actor,Guid order,long version,CancellationToken ct,decimal? expectedSubtotal=null,bool customerAcknowledged=false);
    Task<OrderDataResult> ListAsync(Guid tenant,Guid outlet,Guid actor,Guid? session,int offset,int limit,CancellationToken ct);
    Task<OrderDataResult> DetailsAsync(Guid tenant,Guid outlet,Guid actor,Guid order,CancellationToken ct);
    Task<OrderDataResult> ChangeItemAsync(Guid tenant,Guid outlet,Guid actor,Guid order,Guid item,Guid? menuItem,long version,int quantity,string? notes,OrderItemAction action,CancellationToken ct,Guid? variantId=null,IReadOnlyList<Guid>? modifierOptionIds=null,decimal? expectedLineTotal=null);
    Task<OrderResult> CreateAsync(Guid tenant, Guid outlet, Guid actor, Guid session, Guid order, CancellationToken ct,bool requireNoDraft=false);
    Task<OrderResult> ReadAsync(Guid tenant, Guid outlet, Guid actor, Guid order, CancellationToken ct);
    Task<OrderResult> CancelAsync(Guid tenant, Guid outlet, Guid actor, Guid order, long version, string reason, CancellationToken ct);
}
public static class OrderLifecycle
{
    public static bool CanConfirm(string status,int itemCount) => status == "draft" && itemCount>0;
    public static bool CanCancel(string status) => status == "draft";
}

public static class WaiterConfirmationRules
{
    public static bool Allows(string role,bool acknowledged,decimal? expectedSubtotal)
        => !string.Equals(role,"waiter",StringComparison.OrdinalIgnoreCase) || (acknowledged && expectedSubtotal.HasValue);
}
