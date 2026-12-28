using HospitalityOS.Domain.Constants;

namespace HospitalityOS.Domain.Authorization;

// Design-time templates only. Never use these grants to authorize a request.
public static class RestaurantRoleTemplates
{
    private static readonly Dictionary<string, string[]> Templates = new(StringComparer.OrdinalIgnoreCase)
    {
        [AppRoles.Manager] = [Permissions.TenantRead, Permissions.MembersRead, Permissions.StaffRegister, Permissions.GuestsRead, Permissions.GuestsManage, Permissions.CustomersRead, Permissions.CustomersManage, Permissions.MenuRead, Permissions.TablesRead, Permissions.TablesManage, Permissions.OrdersRead, Permissions.OrdersCreate, Permissions.OrdersUpdate, Permissions.OrdersCancel, Permissions.OrdersOpenItem, Permissions.KotRead, Permissions.KotCreate, Permissions.KotUpdateStatus, Permissions.BillingRead, Permissions.BillingCheckout, Permissions.PaymentsCollect, Permissions.BillingSettle, Permissions.DiscountsApply, Permissions.InventoryRead, Permissions.InventoryManage, Permissions.ReportsOutletRead],
        [AppRoles.Cashier] = [Permissions.TenantRead, Permissions.GuestsRead, Permissions.GuestsManage, Permissions.MenuRead, Permissions.TablesRead, Permissions.OrdersRead, Permissions.BillingRead, Permissions.BillingCheckout, Permissions.PaymentsCollect, Permissions.BillingSettle],
        [AppRoles.Waiter] = [Permissions.TenantRead, Permissions.GuestsRead, Permissions.GuestsManage, Permissions.MenuRead, Permissions.TablesRead, Permissions.OrdersRead, Permissions.OrdersCreate, Permissions.OrdersUpdate, Permissions.OrdersOpenItem, Permissions.KotRead, Permissions.KotCreate],
        [AppRoles.KitchenStaff] = [Permissions.TenantRead, Permissions.MenuRead, Permissions.KotRead, Permissions.KotUpdateStatus],
        [AppRoles.Accountant] = [Permissions.TenantRead, Permissions.BillingRead, Permissions.ReportsOutletRead],
    };

    public static IReadOnlyList<string> GetProposedPermissions(string? role) =>
        role is not null && Templates.TryGetValue(role, out var grants)
            ? Array.AsReadOnly(grants)
            : Array.Empty<string>();
}
