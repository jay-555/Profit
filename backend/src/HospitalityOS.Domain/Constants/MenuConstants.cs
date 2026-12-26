namespace HospitalityOS.Domain.Constants;

public static class MenuDietaryTypes
{
    public const string Veg = "veg";
    public const string NonVeg = "non_veg";
    public const string Egg = "egg";
    public const string Vegan = "vegan";

    public static readonly IReadOnlySet<string> All = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
    {
        Veg,
        NonVeg,
        Egg,
        Vegan
    };

    public static string? Normalize(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        return All.FirstOrDefault(v => v.Equals(value.Trim(), StringComparison.OrdinalIgnoreCase));
    }
}
