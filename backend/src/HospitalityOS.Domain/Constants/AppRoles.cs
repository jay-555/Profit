namespace HospitalityOS.Domain.Constants;

public static class AppRoles
{
    public const string Owner = "owner";
    public const string Admin = "admin";
    public const string Staff = "staff";
    public const string Viewer = "viewer";

    public const string Manager = "manager";
    public const string Cashier = "cashier";
    public const string Waiter = "waiter";
    public const string KitchenStaff = "kitchen_staff";
    public const string Accountant = "accountant";

    public static IReadOnlyList<string> Reserved { get; } = Array.AsReadOnly(Array.Empty<string>());

    public static readonly IReadOnlySet<string> All = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
    {
        Owner,
        Admin,
        Staff,
        Viewer,
        Manager,
        Cashier,
        Waiter,
        KitchenStaff,
        Accountant
    };

    public static bool IsValid(string? role) =>
        !string.IsNullOrWhiteSpace(role) && All.Contains(role);
}
