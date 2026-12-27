using HospitalityOS.Domain.Constants;

namespace HospitalityOS.Application.Abstractions.Notifications;

/// <summary>Critical rings until somebody deals with it, high chimes once, normal is soft and low is silent.</summary>
public enum NotificationPriority { Low, Normal, High, Critical }

/// <summary>What one kind of alert means: how urgent it is, the preference group it belongs to, the permissions a person needs to get it and where it leads.</summary>
public sealed record NotificationKind(string Kind, NotificationPriority Priority, string Group, string Link, IReadOnlyList<string> Requires);

/// <summary>Every kind of alert the database records. A kind missing from here is shown to nobody.</summary>
public static class NotificationCatalogue
{
    public static readonly IReadOnlyList<string> Groups = ["orders", "kitchen", "service", "billing", "stock"];

    private static readonly string[] AcceptOrders = [Permissions.OrdersCreate, Permissions.KotCreate];

    public static readonly IReadOnlyList<NotificationKind> All =
    [
        new("guest_order.new", NotificationPriority.Critical, "orders", "/guest-orders", AcceptOrders),
        new("guest_order.overdue", NotificationPriority.Critical, "orders", "/guest-orders", [.. AcceptOrders, Permissions.OrdersCancel]),
        new("online_order.new", NotificationPriority.Critical, "orders", "/pos", [Permissions.OrdersCreate]),
        new("kitchen.new_ticket", NotificationPriority.High, "kitchen", "/kitchen", [Permissions.KotUpdateStatus]),
        new("kitchen.delayed", NotificationPriority.High, "kitchen", "/kitchen", [Permissions.KotUpdateStatus]),
        new("item.cancelled", NotificationPriority.High, "kitchen", "/kitchen", [Permissions.KotUpdateStatus]),
        new("order.cancelled", NotificationPriority.High, "kitchen", "/kitchen", [Permissions.KotUpdateStatus]),
        new("kitchen.ready", NotificationPriority.High, "service", "/live-tables", [Permissions.TablesRead]),
        new("kitchen.unserved", NotificationPriority.High, "service", "/live-tables", [Permissions.TablesRead]),
        new("table.assigned", NotificationPriority.Normal, "service", "/live-tables", [Permissions.TablesRead]),
        new("bill.requested", NotificationPriority.High, "billing", "/live-tables", [Permissions.BillingCheckout]),
        new("approval.requested", NotificationPriority.High, "billing", "/billing/history", [Permissions.BillingCheckout, Permissions.OrdersCancel]),
        new("approval.granted", NotificationPriority.Normal, "billing", "/billing/history", [Permissions.BillingRead]),
        new("refund.review", NotificationPriority.High, "billing", "/billing/history", [Permissions.BillingCheckout]),
        new("payment.rejected", NotificationPriority.Normal, "billing", "/billing/history", [Permissions.BillingRead]),
        new("stock.out", NotificationPriority.High, "stock", "/inventory", [Permissions.InventoryRead]),
        new("stock.low", NotificationPriority.Normal, "stock", "/inventory", [Permissions.InventoryRead]),
    ];

    public static IReadOnlyList<NotificationKind> For(IReadOnlyCollection<string> granted) =>
        All.Where(kind => kind.Requires.All(granted.Contains)).ToArray();
}

/// <summary><see cref="Priority"/> is the priority in lower case, as the app reads it.</summary>
public sealed record NotificationItem(long Id, string Kind, string Priority, string Group, string Title, string? Body,
    string Link, DateTimeOffset CreatedAt, bool Read, bool Resolved);

public sealed record NotificationGroupSetting(bool Sound = true, bool Popup = true);

/// <summary>One person's choices in one restaurant. A group that isn't listed has sound and pop-ups on.</summary>
public sealed record NotificationSettings(int Volume = 80, bool Muted = false, IReadOnlyDictionary<string, NotificationGroupSetting>? Groups = null)
{
    public NotificationSettings Normalised() => new(Math.Clamp(Volume, 0, 100), Muted,
        NotificationCatalogue.Groups.ToDictionary(group => group,
            group => Groups is not null && Groups.TryGetValue(group, out var chosen) && chosen is not null ? chosen : new NotificationGroupSetting()));
}

/// <summary><see cref="Available"/> is false until the database update is in, and the app then keeps its older alerts.</summary>
public sealed record NotificationFeed(bool Available, IReadOnlyList<NotificationItem> Items, NotificationSettings Settings);

/// <summary>The newest alert and the newest one dealt with at an outlet, to tell when its screens should look again.</summary>
public sealed record NotificationChange(Guid Tenant, Guid Outlet, long LatestId, DateTimeOffset? LatestResolved);

public interface INotificationRepository
{
    Task<NotificationFeed> FeedAsync(Guid tenant, Guid outlet, Guid user, IReadOnlyCollection<string> granted, CancellationToken ct);

    /// <summary>Marks the given alerts read for this person, which also silences them.</summary>
    Task MarkReadAsync(Guid tenant, Guid outlet, Guid user, IReadOnlyList<long> ids, CancellationToken ct);

    /// <summary>False when the database update is not in yet.</summary>
    Task<bool> SaveSettingsAsync(Guid tenant, Guid user, NotificationSettings settings, CancellationToken ct);

    Task<IReadOnlyList<NotificationChange>> RecentChangesAsync(CancellationToken ct);

    Task RaiseOverdueAsync(TimeSpan guestWait, TimeSpan kitchenWait, TimeSpan serveWait, CancellationToken ct);
}
