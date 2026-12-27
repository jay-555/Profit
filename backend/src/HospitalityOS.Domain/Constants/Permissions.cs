namespace HospitalityOS.Domain.Constants;

public static class Permissions
{
    public const string TenantRead = "tenant:read";
    public const string TenantManage = "tenant:manage";

    public const string MembersRead = "members:read";
    public const string MembersManage = "members:manage";
    // Narrow grant: register PIN staff with frontline roles only, at the caller's own outlets.
    public const string StaffRegister = "staff:register";

    public const string PropertiesRead = "properties:read";
    public const string PropertiesManage = "properties:manage";

    public const string BookingsRead = "bookings:read";
    public const string BookingsManage = "bookings:manage";

    public const string GuestsRead = "guests:read";
    public const string GuestsManage = "guests:manage";

    // CRM: the Customers page (list, profile, history) and editing profiles. The ticket uses guests:read/guests:manage.
    public const string CustomersRead = "customers:read";
    public const string CustomersManage = "customers:manage";
    /// <summary>Download the customer list as CSV. Owner only by default; every export is logged.</summary>
    public const string CustomersExport = "customers:export";
    /// <summary>Erase a customer's personal data on request. Owner only by default; logged.</summary>
    public const string CustomersErase = "customers:erase";

    public const string MenuRead = "menu:read";
    public const string MenuManage = "menu:manage";
    public const string MenuToggleAvailability = "menu:toggle_availability";

    public const string InventoryRead = "inventory:read";
    public const string InventoryManage = "inventory:manage";

    public const string ReportsRead = "reports:read";

    /// <summary>Open the activity log. Owners and admins see the whole restaurant, other roles only their outlets.</summary>
    public const string AuditRead = "audit:read";
    /// <summary>Download the activity log. The owner's until they give it to someone.</summary>
    public const string AuditExport = "audit:export";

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
    /// <summary>Add a one-off item with a custom name and price that is not on the menu.</summary>
    public const string OrdersOpenItem = "orders:open_item";
    public const string KotRead = "kot:read";
    public const string KotCreate = "kot:create";
    public const string KotUpdateStatus = "kot:update_status";
    public const string BillingRead = "billing:read";
    public const string BillingSettle = "billing:settle";
    public const string BillingCheckout = "billing:checkout";
    public const string PaymentsCollect = "payments:collect";
    public const string PaymentsRefund = "payments:refund";
    public const string DiscountsApply = "discounts:apply";
    public const string ReportsOutletRead = "reports:outlet_read";
    public const string ReportsFinancialRead = "reports:financial_read";

    // WTR-1.1: design identifiers only; never add to All before enforcement and migration gates.
    public const string DiningOpenSession = "dining:open_session";
    public const string DiningCustomerRead = "dining:customer_read";
    public const string DiningCustomerAttach = "dining:customer_attach";
    public const string DiningPayableRead = "dining:payable_read";
    public const string DiningBillRequest = "dining:bill_request";


    public static IReadOnlyList<string> Reserved { get; } = Array.AsReadOnly(new string[]
    {
        MembersActivate,
        MembersAssignOutlets,
        PaymentsRefund,
        DiscountsApply,
        ReportsOutletRead,
        ReportsFinancialRead,
        DiningOpenSession,
        DiningCustomerRead,
        DiningCustomerAttach,
        DiningPayableRead,
        DiningBillRequest
    });

    // Active permissions only. Owner grants are derived from this list.
    public static readonly IReadOnlyList<string> All =
    [
        TenantRead,
        TenantManage,
        MembersRead,
        MembersManage,
        StaffRegister,
        RolesRead,
        RolesManage,
        TablesRead,
        TablesManage,
        OrdersRead,
        OrdersCreate,
        OrdersUpdate,
        OrdersCancel,
        OrdersOpenItem,
        KotRead,
        KotCreate,
        KotUpdateStatus,
        BillingRead,
        BillingCheckout,
        BillingSettle,
        PaymentsCollect,
        PropertiesRead,
        PropertiesManage,
        BookingsRead,
        BookingsManage,
        GuestsRead,
        GuestsManage,
        CustomersRead,
        CustomersManage,
        CustomersExport,
        CustomersErase,
        MenuRead,
        MenuManage,
        MenuToggleAvailability,
        InventoryRead,
        InventoryManage,
        ReportsRead,
        AuditRead,
        AuditExport
    ];

    /// <summary>
    /// What the Super Admin can switch on or off for one restaurant admin. Opening the workspace always stays on
    /// (disable the account instead), and properties and bookings have no screens yet.
    /// </summary>
    public static readonly IReadOnlyList<string> SuperAdminControlled = Array.AsReadOnly(
        All.Except([TenantRead, PropertiesRead, PropertiesManage, BookingsRead, BookingsManage]).ToArray());
}
