namespace HospitalityOS.Application.Billing;

/// <summary>Outlet coupon codes: 2 to 32 letters or digits, stored and compared in uppercase.</summary>
public static class CouponCodes
{
    public static string? Normalize(string? code)
    {
        var normalized = code?.Trim().ToUpperInvariant() ?? "";
        if (normalized.Length is < 2 or > 32 || normalized.Any(c => !char.IsAsciiLetterOrDigit(c)))
            return null;
        return normalized;
    }
}
