namespace HospitalityOS.Application.Abstractions.Tenancy;
public static class OrderCancellationRules
{
    public const int MaxReasonLength=500;
    public static bool TryNormalize(string? reason,out string normalized)
    {
        normalized=reason?.Trim()??string.Empty;
        return normalized.Length is >0 and <=MaxReasonLength
            && !normalized.Any(char.IsControl);
    }
}
