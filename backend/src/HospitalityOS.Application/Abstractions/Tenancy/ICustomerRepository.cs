namespace HospitalityOS.Application.Abstractions.Tenancy;

/// <summary>A row on the Customers page. Phone is masked to its last four digits.</summary>
public sealed record CustomerListItem(Guid Id, string? Name, string Phone, int Visits, long SpendMinor, DateTimeOffset? LastVisitAt);
public sealed record CustomerPage(IReadOnlyList<CustomerListItem> Customers, int Offset, int Limit, bool HasMore);
public sealed record CustomerDish(string Name, int Quantity);
/// <summary>
/// One customer across the restaurant. Visits count the table and takeaway sessions they were linked to; spend and
/// bills come from the copy of the customer kept on each issued bill.
/// </summary>
public sealed record CustomerProfile(Guid Id, string Phone, string? Name, string? Email, DateOnly? Birthday, DateOnly? Anniversary,
    DateTimeOffset CreatedAt, long Version, int Visits, int Bills, long SpendMinor, long AverageBillMinor,
    DateTimeOffset? FirstVisitAt, DateTimeOffset? LastVisitAt, IReadOnlyList<CustomerDish> TopDishes);
public sealed record CustomerBill(Guid BillId, string BillNumber, Guid OutletId, string OutletName, DateTimeOffset IssuedAt, long TotalMinor, string Status);
public sealed record CustomerBillPage(IReadOnlyList<CustomerBill> Bills, int Offset, int Limit, bool HasMore);
/// <summary>Profile fields staff may edit. The phone is the customer's identity and is not edited here.</summary>
public sealed record CustomerUpdate(string? Name, string? Email, DateOnly? Birthday, DateOnly? Anniversary, long? Version);
public sealed record CustomerResult<T>(int StatusCode, T? Data = default, string? Error = null);

public interface ICustomerRepository
{
    Task<CustomerResult<CustomerPage>> ListAsync(Guid tenant, Guid outlet, Guid actor, string? query, int offset, int limit, CancellationToken ct);
    Task<CustomerResult<CustomerProfile>> ProfileAsync(Guid tenant, Guid outlet, Guid actor, Guid customer, CancellationToken ct);
    Task<CustomerResult<CustomerBillPage>> BillsAsync(Guid tenant, Guid outlet, Guid actor, Guid customer, int offset, int limit, CancellationToken ct);
    Task<CustomerResult<CustomerProfile>> UpdateAsync(Guid tenant, Guid outlet, Guid actor, Guid customer, CustomerUpdate update, CancellationToken ct);
}

public static class CustomerRules
{
    public const int MaxQuery = 60;

    /// <summary>A search is by phone when it is digits (with spaces, +, - or brackets) and has at least 3 digits.</summary>
    public static (string? Digits, string? Name)? ParseQuery(string? query)
    {
        var q = query?.Trim();
        if (string.IsNullOrEmpty(q)) return (null, null);
        if (q.Length > MaxQuery || q.Any(char.IsControl)) return null;
        if (q.All(c => char.IsAsciiDigit(c) || c is ' ' or '+' or '-' or '(' or ')'))
        {
            var digits = new string(q.Where(char.IsAsciiDigit).ToArray());
            return digits.Length >= 3 ? (digits, null) : null;
        }
        return (null, q);
    }

    /// <summary>Returns the cleaned update, or the reason it is refused.</summary>
    public static (CustomerUpdate? Update, string? Error) Validate(CustomerUpdate input, DateOnly today)
    {
        if (input.Version is not long version || version < 0) return (null, "Reload the customer and try again.");
        var name = input.Name?.Trim();
        if (name is { Length: > 120 } || name?.Any(char.IsControl) == true) return (null, "Enter a name of up to 120 characters.");
        var email = input.Email?.Trim();
        if (!string.IsNullOrEmpty(email) && (email.Length is < 3 or > 254 || email.Any(c => char.IsWhiteSpace(c) || char.IsControl(c))
            || email.Count(c => c == '@') != 1 || email.StartsWith('@') || email.EndsWith('@')))
            return (null, "Enter a valid email address.");
        static bool Valid(DateOnly? day, DateOnly today) => day is null || (day.Value.Year >= 1900 && day.Value <= today);
        if (!Valid(input.Birthday, today)) return (null, "Enter a birthday in the past.");
        if (!Valid(input.Anniversary, today)) return (null, "Enter an anniversary in the past.");
        return (new(string.IsNullOrEmpty(name) ? null : name, string.IsNullOrEmpty(email) ? null : email.ToLowerInvariant(),
            input.Birthday, input.Anniversary, version), null);
    }

    public static string Mask(string phone) => "••••" + (phone.Length > 4 ? phone[^4..] : phone);
}
