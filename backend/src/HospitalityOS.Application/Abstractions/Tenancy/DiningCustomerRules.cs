namespace HospitalityOS.Application.Abstractions.Tenancy;

public static class DiningCustomerRules
{
    public static string? NormalizePhone(string? phone)
    {
        if (string.IsNullOrWhiteSpace(phone) || phone.Length > 40) return null;

        var input = phone.Trim();
        if (input.Skip(input.StartsWith('+') ? 1 : 0)
            .Any(character => !char.IsAsciiDigit(character) && character is not (' ' or '-' or '(' or ')')))
            return null;

        var digits = new string(input.Where(char.IsAsciiDigit).ToArray());
        if (digits.Length == 10 && !input.StartsWith('+')) return "+91" + digits;
        if (!input.StartsWith('+') && (digits.Length != 12 || !digits.StartsWith("91"))) return null;
        return digits.Length is >= 8 and <= 15 && digits[0] != '0' ? "+" + digits : null;
    }

    public static DiningCustomerInput? Normalize(DiningCustomerInput input)
    {
        var phone = NormalizePhone(input.Phone);
        var name = input.Name?.Trim();
        if (phone is null || name is { Length: > 120 } || name?.Any(char.IsControl) == true)
            return null;

        return new(phone, string.IsNullOrEmpty(name) ? null : name);
    }
}
