using System.Reflection;
using HospitalityOS.Api.Controllers;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Routing;
using Xunit;

namespace HospitalityOS.Application.Tests;

/// <summary>
/// Every action the API offers that can change something is listed here once. A new one fails this test until someone
/// decides whether the activity log records it. That a listed one really is recorded is tested where it is made.
/// </summary>
public sealed class AuditCoverageTests
{
    /// <summary>The activity log has an entry for it.</summary>
    private static readonly string[] Logged =
    [
        // Sign-ins, team and access
        "AuditLog.RestaurantExport", "AuditLog.PlatformExport", "AuditLog.RestaurantCheck", "AuditLog.PlatformCheck",
        "SignIns.Record", "SignIns.Failed", "SignIns.SignOutEverywhere", "SecondStep.Set",
        "StaffPin.ChangeCode", "StaffPin.Save", "StaffPin.RemoveDevice", "StaffPin.AddDeviceCode", "StaffPin.SignIn",
        "StaffPin.ChangeMyPin", "StaffPin.SignOutStaff", "StaffPin.Unlock", "StaffPin.ChangeMobile", "StaffPin.SignOutEverywhere",
        "Till.Create", "Till.Update", "Till.Remove", "Till.SignIn",
        "TenantMembers.AddMember", "TenantMembers.UpdateMember", "TenantMembers.RemoveMember",
        "TenantRoles.Create", "TenantRoles.Edit", "TenantRoles.Delete", "TenantRoles.SetOverride",
        "StaffOutletAssignments.Replace", "EmployeeDetails.Put",
        "EmployeeInvitations.Create", "EmployeeInvitations.Send", "EmployeeInvitations.Change", "StaffInvitationAcceptance.Accept",
        "AdminRestaurants.UpdateAdminAccess", "AdminRestaurants.RegisterRestaurant", "AdminRestaurants.UpdateStatus",
        // Customer data
        "Customers.SetConsent", "Customers.Erase", "LiveTables.SetCustomerConsent",
        // Menu
        "MenuItems.CreateMenuItem", "MenuItems.BulkAddDishes", "MenuItems.UndoBulk", "MenuItems.BulkEditDishes", "MenuItems.UpdateMenuItem", "MenuItems.SetMenuItemArchived", "MenuItems.UpsertOutletMenuItem",
        "MenuExtras.CreateSharedAddonGroup", "MenuExtras.UpdateSharedAddonGroup", "MenuExtras.DeleteSharedAddonGroup",
        "MenuExtras.CreateTimedMenu", "MenuExtras.UpdateTimedMenu", "MenuExtras.DeleteTimedMenu", "MenuExtras.SaveAreaPrices",
        "MenuItems.ToggleAvailability", "MenuItems.ToggleOutletAvailability", "MenuItems.DeleteMenuItem",
        "MenuCategories.CreateCategory", "MenuCategories.UpdateCategory", "MenuCategories.SetCategoryArchived", "MenuCategories.DeleteCategory",
        "KitchenStations.CreateKitchenStation", "KitchenStations.UpdateKitchenStation", "KitchenStations.DeleteKitchenStation",
        "OutletVariantPricing.Put", "OutletVariantPricing.Reset", "OutletModifierPricing.Put", "OutletModifierPricing.Reset",
        // Settings
        "RestaurantSetup.Save", "RestaurantSetup.SaveOutlet", "Outlets.CreateOutlet", "Outlets.UpdateOutlet",
        "OutletTaxPolicy.Save", "OutletTaxPolicy.ApplyDefaults", "BillingRules.Save", "LoyaltyRules.Save", "ReceiptPreferences.Save",
        "PaymentPreferences.Save", "OutletPayments.Save", "OutletCoupons.Create", "OutletCoupons.Disable",
        "Customers.CreateTag", "Customers.UpdateTag", "Customers.SetTagDiscount", "Customers.DeleteTag", "LiveTables.SaveCustomerCapture",
        "Merchant.Connect", "Merchant.Callback", "Merchant.Disconnect", "PaymentWebhook.Receive",
        "CashfreeOAuth.Callback", "CashfreeOAuth.Disconnect", "CashfreeOnboarding.LinkExisting", "CashfreeOnboarding.Start", "CashfreeOnboarding.Refresh",
        "DiningSetup.AddArea", "DiningSetup.RenameArea", "DiningSetup.DeleteArea", "DiningSetup.AddTable", "DiningSetup.UpdateTable",
        "DiningSetup.DeleteTable", "DiningSetup.AddTables", "TableQr.SetEnabled", "TableQr.ReplaceCode",
        // Money: a discount, a due or a correction, not an ordinary bill or payment
        "CheckoutBilling.Issue", "SessionCheckout.Issue", "SessionCheckout.Split", "SessionCheckout.UndoSplit", "BillPayments.Record",
        "SessionCashSettle.Settle", "SessionComplimentary.Make", "SalesReturn.Make", "Dues.Collect", "FinancialCorrection.Submit", "FinancialCorrection.Approve", "PaymentActivity.Execute", "PaymentAttempts.Reject",
        "BillReceipt.Reprinted",
        // Orders
        "Orders.Cancel", "DiningTicket.CancelItem", "DiningTicket.Reprint", "KotPrint.Print", "LiveTables.Merge", "LiveTables.Transfer",
        "LiveTables.Release", "GuestOrders.Decline", "ChannelOrders.Reject"
    ];

    /// <summary>
    /// Not in the activity log yet. Stock already keeps its own locked history of movements. Customer details need care about what is kept.
    /// </summary>
    private static readonly string[] Planned =
    [
        "Inventory.Adjust", "Inventory.CreateItem", "Inventory.CreateSupplier", "Inventory.Restock", "Inventory.SaveRecipe", "Inventory.UpdateItem",
        "Inventory.UpdatePar", "Inventory.UpdateSupplier", "Supply.Apply", "Customers.Update", "Customers.SetTags", "Customers.SetBusiness",
        "LiveTables.SetCustomerBusiness", "LiveTables.AttachCustomer", "LiveTables.DetachCustomer", "Orders.MergeTakeaway"
    ];

    /// <summary>Everyday steps that would only bury the entries that matter.</summary>
    private static readonly string[] Routine =
    [
        // A photo changes no dish until the dish is saved with it, which is logged.
        "MenuPhotos.Upload",
        "BillingPreview.Preview", "BillQuote.Quote", "CheckoutBilling.Preview", "SessionCheckout.Preview", "CashfreeOAuth.Connect",
        "CashfreeOnboarding.CreateLink", "ChannelOrders.Accept", "ChannelOrders.Map", "ChannelOrders.Ready",
        "ChannelOrders.Simulate", "DiningTicket.OpenAndSend", "DiningTicket.SendDraft", "DiningTicket.SendRound",
        "DiningTicket.SetGuests", "DiningTicket.SetWaiter", "GuestOrders.Accept", "Kot.Dispatch", "Kot.Start", "Kot.Ready",
        "Kot.Serve", "Notifications.Read", "Notifications.Save", "LiveTables.Open", "LiveTables.OpenOrder", "LiveTables.OpenScoped", "LiveTables.OpenTakeaway",
        "LiveTables.OpenDelivery", "LiveTables.Close", "LiveTables.CloseTakeaway", "LiveTables.CloseDelivery",
        "LiveTables.Ready", "LiveTables.FindCustomer", "LiveTables.FindScopedCustomer", "LiveTables.SaveDeliveryAddress",
        "MenuCategories.ReorderCategories", "Orders.Create", "Orders.Add", "Orders.AddFirstItem", "Orders.Update",
        "Orders.Customize", "Orders.Confirm", "Orders.SendToKitchen", "Orders.OpenTakeaway", "Orders.SessionSummaries",
        "Orders.ValidateModifiers", "OutletFavourites.Add", "OutletFavourites.Remove", "PublicQr.Place",
        "SessionBillRequests.RequestBill", "StaffPin.Logout", "TableBill.Request", "TableQr.CreateMissingCodes",
        "PaymentAttempts.Start", "PaymentAttempts.Checkout", "PaymentAttempts.Confirm", "OrderSettlement.Complete", "SessionSettlement.Settle", "CashfreeWebhook.Receive", "KotPrint.Retry",
        // Only a draft can be removed; a sent order has to be cancelled.
        "Orders.Remove"
    ];

    [Fact]
    public void EveryChangeTheApiOffersIsLoggedOrMarkedAsRoutine()
    {
        var offered = typeof(AuditLogController).Assembly.GetTypes()
            .Where(type => typeof(ControllerBase).IsAssignableFrom(type) && !type.IsAbstract)
            .SelectMany(type => type.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly)
                .Where(method => method.GetCustomAttributes<HttpMethodAttribute>()
                    .Any(route => route.HttpMethods.Any(verb => verb is not ("GET" or "HEAD"))))
                .Select(method => $"{(type.Name.EndsWith("Controller", StringComparison.Ordinal) ? type.Name[..^10] : type.Name)}.{method.Name}"))
            .Distinct().ToArray();
        string[] listed = [.. Logged, .. Planned, .. Routine];

        Assert.Empty(offered.Except(listed).Order());
        Assert.Empty(listed.Except(offered).Order());
        Assert.Equal(listed.Length, listed.Distinct().Count());
    }
}
