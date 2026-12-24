namespace HospitalityOS.Application.Abstractions.Tenancy;

/// <summary>A staff member who can be named as the waiter or captain of a table visit.</summary>
public sealed record FloorWaiter(Guid MemberId, string Name, string Role);

public static class WaiterAssignmentRules
{
    /// <summary>Floor roles that can be assigned. There is no captain role; a manager stands in as captain.</summary>
    public static readonly string[] AssignableRoles = ["waiter", "manager", "cashier", "owner", "admin"];

    public static bool IsAssignableRole(string? role) =>
        role is not null && AssignableRoles.Contains(role, StringComparer.Ordinal);
}
