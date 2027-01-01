using HospitalityOS.Domain.Constants;

namespace HospitalityOS.Domain.Authorization;

public static class RolePermissions
{
    private static readonly IReadOnlyDictionary<string, IReadOnlySet<string>> Map =
        new Dictionary<string, IReadOnlySet<string>>(StringComparer.OrdinalIgnoreCase)
        {
            [AppRoles.Owner] = new HashSet<string>(Permissions.All, StringComparer.OrdinalIgnoreCase),
            [AppRoles.Admin] = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
            {
                Permissions.TenantRead,
                Permissions.MembersRead,
                Permissions.MembersManage,
                Permissions.RolesRead,
                Permissions.PropertiesRead,
                Permissions.PropertiesManage,
                Permissions.BookingsRead,
                Permissions.BookingsManage,
                Permissions.GuestsRead,
                Permissions.GuestsManage,
                Permissions.CustomersRead,
                Permissions.CustomersManage,
                Permissions.MenuRead,
                Permissions.MenuManage,
                Permissions.MenuToggleAvailability,
                Permissions.InventoryRead,
                Permissions.InventoryManage,
                Permissions.ReportsRead,
                Permissions.AuditRead
            },
            [AppRoles.Staff] = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
            {
                Permissions.TenantRead,
                Permissions.PropertiesRead,
                Permissions.BookingsRead,
                Permissions.BookingsManage,
                Permissions.GuestsRead,
                Permissions.GuestsManage,
                Permissions.MenuRead,
                Permissions.InventoryRead
            },
            [AppRoles.Viewer] = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
            {
                Permissions.TenantRead,
                Permissions.PropertiesRead,
                Permissions.BookingsRead,
                Permissions.GuestsRead,
                Permissions.CustomersRead,
                Permissions.MenuRead,
                Permissions.InventoryRead,
                Permissions.ReportsRead
            },
            [AppRoles.Manager] = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
            {
                Permissions.TenantRead,
                Permissions.MembersRead,
                Permissions.StaffRegister,
                Permissions.GuestsRead,
                Permissions.GuestsManage,
                Permissions.CustomersRead,
                Permissions.CustomersManage,
                Permissions.MenuRead,
                Permissions.TablesRead,
                Permissions.TablesManage,
                Permissions.OrdersRead,
                Permissions.OrdersCreate,
                Permissions.OrdersUpdate,
                Permissions.OrdersCancel,
                Permissions.OrdersOpenItem,
                Permissions.KotRead,
                Permissions.KotCreate,
                Permissions.KotUpdateStatus,
                Permissions.BillingRead,
                Permissions.BillingCheckout,
                Permissions.PaymentsCollect,
                Permissions.BillingSettle,
                Permissions.InventoryRead,
                Permissions.InventoryManage
            },
            [AppRoles.Cashier] = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
            {
                Permissions.TenantRead,
                Permissions.GuestsRead,
                Permissions.GuestsManage,
                Permissions.MenuRead,
                Permissions.TablesRead,
                Permissions.OrdersRead,
                Permissions.BillingRead,
                Permissions.BillingCheckout,
                Permissions.PaymentsCollect,
                Permissions.BillingSettle
            },
            [AppRoles.Waiter] = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
            {
                Permissions.TenantRead,
                Permissions.GuestsRead,
                Permissions.GuestsManage,
                Permissions.MenuRead,
                Permissions.TablesRead,
                Permissions.OrdersRead,
                Permissions.OrdersCreate,
                Permissions.OrdersUpdate,
                Permissions.OrdersOpenItem,
                Permissions.KotRead,
                Permissions.KotCreate
            },
            [AppRoles.KitchenStaff] = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
            {
                Permissions.TenantRead,
                Permissions.MenuRead,
                Permissions.KotRead,
                Permissions.KotUpdateStatus
            },
            [AppRoles.Accountant] = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
            {
                Permissions.TenantRead,
                Permissions.BillingRead
            }
        };

    public static IReadOnlyCollection<string> GetPermissionsForRole(string? role)
    {
        if (string.IsNullOrWhiteSpace(role) || !Map.TryGetValue(role, out var permissions))
        {
            return Array.Empty<string>();
        }

        return Array.AsReadOnly(permissions.ToArray());
    }

    public static bool HasPermission(string? role, string permission)
    {
        if (string.IsNullOrWhiteSpace(role) || !Map.TryGetValue(role, out var permissions))
        {
            return false;
        }

        return !string.IsNullOrWhiteSpace(permission) &&
            Permissions.All.Contains(permission, StringComparer.OrdinalIgnoreCase) &&
            permissions.Contains(permission);
    }
}
