namespace HospitalityOS.Application.Abstractions.Channels;

public sealed record ChannelOrderItemDto(Guid Id, string ExternalName, string? ExternalCode, int Quantity, decimal UnitPrice,
    Guid? MenuItemId, string? MenuItemName, bool Mapped);

public sealed record ChannelOrderDto(Guid Id, string Channel, string ExternalOrderId, string Status, string Adapter,
    Guid? SessionId, string CustomerName, string CustomerPhone, string DeliveryAddress, DateTimeOffset ReceivedAt,
    int UnmappedCount, IReadOnlyList<ChannelOrderItemDto> Items);

public sealed record ChannelOrderList(IReadOnlyList<ChannelOrderDto> Orders, bool SimulatedFeed);

public sealed record IncomingChannelItem(string Name, string? Code, int Quantity, decimal UnitPrice);

public sealed record IncomingChannelOrder(string Channel, string ExternalOrderId, string CustomerName, string CustomerPhone,
    string DeliveryAddress, IReadOnlyList<IncomingChannelItem> Items);

public sealed record ChannelOrderResult(int StatusCode, ChannelOrderDto? Order = null, string? Error = null, string? Code = null);
public sealed record ChannelOrderListResult(int StatusCode, ChannelOrderList? List = null, string? Error = null);

public interface IChannelOrderRepository
{
    Task<ChannelOrderListResult> ListAsync(Guid tenant, Guid outlet, Guid actor, CancellationToken ct);
    Task<ChannelOrderResult> ReceiveAsync(Guid tenant, Guid outlet, Guid actor, IncomingChannelOrder incoming, CancellationToken ct);
    Task<ChannelOrderResult> SimulateAsync(Guid tenant, Guid outlet, Guid actor, string channel, bool includeUnmapped, CancellationToken ct);
    Task<ChannelOrderResult> MapItemAsync(Guid tenant, Guid outlet, Guid actor, Guid orderId, Guid itemId, Guid menuItemId, CancellationToken ct);
    Task<ChannelOrderResult> AcceptAsync(Guid tenant, Guid outlet, Guid actor, Guid orderId, CancellationToken ct);
    Task<ChannelOrderResult> RejectAsync(Guid tenant, Guid outlet, Guid actor, Guid orderId, string? reason, CancellationToken ct);
    Task<ChannelOrderResult> ReadyAsync(Guid tenant, Guid outlet, Guid actor, Guid orderId, CancellationToken ct);
}
