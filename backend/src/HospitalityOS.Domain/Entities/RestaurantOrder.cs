namespace HospitalityOS.Domain.Entities;

public enum RestaurantOrderStatus { Draft, Confirmed, Cancelled, Completed }

public sealed class RestaurantOrder
{
    public Guid Id { get; init; }
    public Guid TenantId { get; init; }
    public Guid OutletId { get; init; }
    public Guid SessionId { get; init; }
    public RestaurantOrderStatus Status { get; init; }
    public string Currency { get; init; } = "INR";
    public long Version { get; init; }
    public Guid CreatedBy { get; init; }
    public DateTimeOffset CreatedAt { get; init; }
    public DateTimeOffset UpdatedAt { get; init; }
}
public sealed class RestaurantOrderItem
{
    public Guid Id { get; init; }
    public Guid OrderId { get; init; }
    public Guid TenantId { get; init; }
    public Guid OutletId { get; init; }
    public Guid MenuItemId { get; init; }
    public Guid? VariantId { get; init; }
    public string ItemName { get; init; } = "";
    public string? VariantName { get; init; }
    public string TaxCategory { get; init; } = "";
    public decimal UnitPrice { get; init; }
    public int Quantity { get; init; }
    public string? Notes { get; init; }
}
public sealed class RestaurantOrderItemModifier
{
    public Guid Id { get; init; }
    public Guid OrderItemId { get; init; }
    public Guid TenantId { get; init; }
    public Guid OutletId { get; init; }
    public Guid ModifierOptionId { get; init; }
    public string GroupName { get; init; } = "";
    public string OptionName { get; init; } = "";
    public decimal UnitPrice { get; init; }
}
public sealed class RestaurantOrderEvent
{
    public Guid Id { get; init; }
    public Guid OrderId { get; init; }
    public Guid TenantId { get; init; }
    public Guid OutletId { get; init; }
    public long Version { get; init; }
    public string EventType { get; init; } = "";
    public Guid ActorId { get; init; }
    public string? Reason { get; init; }
    public DateTimeOffset OccurredAt { get; init; }
}
