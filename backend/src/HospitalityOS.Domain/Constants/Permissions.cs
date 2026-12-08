namespace HospitalityOS.Domain.Constants;

public static class Permissions
{
    public const string TenantRead = "tenant:read";
    public const string TenantManage = "tenant:manage";

    public const string MembersRead = "members:read";
    public const string MembersManage = "members:manage";

    public const string PropertiesRead = "properties:read";
    public const string PropertiesManage = "properties:manage";

    public const string BookingsRead = "bookings:read";
    public const string BookingsManage = "bookings:manage";

    public const string GuestsRead = "guests:read";
    public const string GuestsManage = "guests:manage";

    public const string MenuRead = "menu:read";
    public const string MenuManage = "menu:manage";
    public const string MenuToggleAvailability = "menu:toggle_availability";

    public const string InventoryRead = "inventory:read";
    public const string InventoryManage = "inventory:manage";

    public const string ReportsRead = "reports:read";

    // Reserved identifiers: not granted until their enforcement is implemented.
    public const string MembersActivate = "members:activate";
    public const string MembersAssignOutlets = "members:assign_outlets";
    public const string RolesRead = "roles:read";
    public const string RolesManage = "roles:manage";
    public const string TablesRead = "tables:read";
    public const string TablesManage = "tables:manage";
    public const string OrdersRead = "orders:read";
    public const string OrdersCreate = "orders:create";
    public const string OrdersUpdate = "orders:update";
    public const string OrdersCancel = "orders:cancel";
    public const string KotRead = "kot:read";
    public const string KotCreate = "kot:create";
    public const string KotUpdateStatus = "kot:update_status";
    public const string BillingRead = "billing:read";
    public const string BillingCheckout = "billing:checkout";
    public const string PaymentsCollect = "payments:collect";
    public const string PaymentsRefund = "payments:refund";
    public const string DiscountsApply = "discounts:apply";
    public const string ReportsOutletRead = "reports:outlet_read";
    public const string ReportsFinancialRead = "reports:financial_read";

    public static IReadOnlyList<string> Reserved { get; } = Array.AsReadOnly(new string[]
    {
        MembersActivate,
        MembersAssignOutlets,
        BillingCheckout,
        PaymentsCollect,
        PaymentsRefund,
        DiscountsApply,
        ReportsOutletRead,
        ReportsFinancialRead
    });

    // Active permissions only. Owner grants are derived from this list.
    public static readonly IReadOnlyList<string> All =
    [
        TenantRead,
        TenantManage,
        MembersRead,
        MembersManage,
        RolesRead,
        RolesManage,
        TablesRead,
        TablesManage,
        OrdersRead,
        OrdersCreate,
        OrdersUpdate,
        OrdersCancel,
        KotRead,
        KotCreate,
        KotUpdateStatus,
        BillingRead,
        PropertiesRead,
        PropertiesManage,
        BookingsRead,
        BookingsManage,
        GuestsRead,
        GuestsManage,
        MenuRead,
        MenuManage,
        MenuToggleAvailability,
        InventoryRead,
        InventoryManage,
        ReportsRead
    ];
}
