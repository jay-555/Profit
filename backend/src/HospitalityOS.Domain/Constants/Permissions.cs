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

    public const string ReportsRead = "reports:read";

    public static readonly IReadOnlyList<string> All =
    [
        TenantRead,
        TenantManage,
        MembersRead,
        MembersManage,
        PropertiesRead,
        PropertiesManage,
        BookingsRead,
        BookingsManage,
        GuestsRead,
        GuestsManage,
        MenuRead,
        MenuManage,
        MenuToggleAvailability,
        ReportsRead
    ];
}
