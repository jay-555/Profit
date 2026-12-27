using System.Text.RegularExpressions;

namespace HospitalityOS.Application.Billing;

public sealed record OutletTaxPolicyDto(
    string TaxCategory,
    string Treatment,
    string PriceMode,
    int CgstBps,
    int SgstBps,
    int IgstBps,
    bool IsApproved,
    DateTimeOffset? UpdatedAt = null);

public sealed record OutletTaxPolicyOverviewDto(
    Guid OutletId,
    string OutletName,
    string GstScheme,
    string TaxMode,
    string? InvoicePrefix,
    string? Gstin,
    IReadOnlyList<OutletTaxPolicyDto> Policies,
    IReadOnlyList<string> MenuTaxCategories);

public sealed record SaveOutletTaxPolicyItem(
    string TaxCategory,
    string Treatment,
    string PriceMode,
    int CgstBps,
    int SgstBps,
    int IgstBps,
    bool IsApproved);

public sealed record SaveOutletTaxPoliciesRequest(IReadOnlyList<SaveOutletTaxPolicyItem> Policies);

/// <summary>A tax category a dish can use, and the outlets that cannot bill it because they have no approved rule for it.</summary>
public sealed record MenuTaxCategoryDto(string Name, IReadOnlyList<Guid> OutletsWithoutRule);

public interface IOutletTaxPolicyRepository
{
    /// <summary>Every tax category that has a rule at some active outlet or is already used by a dish.</summary>
    Task<IReadOnlyList<MenuTaxCategoryDto>> GetMenuCategoriesAsync(Guid tenantId, CancellationToken ct = default);

    Task<OutletTaxPolicyOverviewDto?> GetAsync(Guid tenantId, Guid outletId, CancellationToken ct = default);

    Task<OutletTaxPolicyOverviewDto?> SaveAsync(
        Guid tenantId,
        Guid outletId,
        Guid actorId,
        SaveOutletTaxPoliciesRequest request,
        CancellationToken ct = default);

    Task<OutletTaxPolicyOverviewDto?> ApplyDefaultsAsync(
        Guid tenantId,
        Guid outletId,
        Guid actorId,
        CancellationToken ct = default);
}

public static class OutletTaxPolicyRules
{
    private static readonly Regex CategoryPattern = new("^[a-z0-9][a-z0-9_-]{0,39}$", RegexOptions.Compiled);

    public static bool TryParseTreatment(string? raw, out GstTreatment treatment)
    {
        treatment = default;
        if (string.IsNullOrWhiteSpace(raw)) return false;
        switch (raw.Trim().ToLowerInvariant().Replace("-", "_"))
        {
            case "exempt":
                treatment = GstTreatment.Exempt;
                return true;
            case "zero_rated":
            case "zerorated":
                treatment = GstTreatment.ZeroRated;
                return true;
            case "intra_state":
            case "intrastate":
                treatment = GstTreatment.IntraState;
                return true;
            case "inter_state":
            case "interstate":
                treatment = GstTreatment.InterState;
                return true;
            default:
                return false;
        }
    }

    public static string ToDbTreatment(GstTreatment treatment) => treatment switch
    {
        GstTreatment.Exempt => "exempt",
        GstTreatment.ZeroRated => "zero_rated",
        GstTreatment.IntraState => "intra_state",
        GstTreatment.InterState => "inter_state",
        _ => throw new ArgumentOutOfRangeException(nameof(treatment), treatment, null)
    };

    public static bool TryParsePriceMode(string? raw, out GstPriceMode mode)
    {
        mode = default;
        if (string.IsNullOrWhiteSpace(raw)) return false;
        switch (raw.Trim().ToLowerInvariant())
        {
            case "inclusive":
                mode = GstPriceMode.Inclusive;
                return true;
            case "exclusive":
                mode = GstPriceMode.Exclusive;
                return true;
            default:
                return false;
        }
    }

    public static string ToDbPriceMode(GstPriceMode mode) => mode switch
    {
        GstPriceMode.Inclusive => "inclusive",
        GstPriceMode.Exclusive => "exclusive",
        _ => throw new ArgumentOutOfRangeException(nameof(mode), mode, null)
    };

    public static SaveOutletTaxPolicyItem NormalizeAndValidate(SaveOutletTaxPolicyItem item)
    {
        ArgumentNullException.ThrowIfNull(item);

        var category = item.TaxCategory?.Trim().ToLowerInvariant() ?? string.Empty;
        if (string.IsNullOrEmpty(category) || category.Contains(':') || !CategoryPattern.IsMatch(category))
        {
            throw new ArgumentException(
                "Tax category must be 1 to 40 lowercase alphanumeric, '_' or '-' characters without ':'.");
        }

        if (!TryParseTreatment(item.Treatment, out var treatment))
            throw new ArgumentException($"Unsupported tax treatment '{item.Treatment}'.");

        if (!TryParsePriceMode(item.PriceMode, out var priceMode))
            throw new ArgumentException($"Unsupported price mode '{item.PriceMode}'.");

        if (item.CgstBps is < 0 or > 10000 ||
            item.SgstBps is < 0 or > 10000 ||
            item.IgstBps is < 0 or > 10000)
        {
            throw new ArgumentException("Tax rates (bps) must be between 0 and 10000.");
        }

        if (treatment is GstTreatment.Exempt or GstTreatment.ZeroRated &&
            (item.CgstBps != 0 || item.SgstBps != 0 || item.IgstBps != 0))
        {
            throw new ArgumentException("Exempt and zero-rated categories must have 0 bps tax rates.");
        }

        if (treatment == GstTreatment.IntraState && item.IgstBps != 0)
            throw new ArgumentException("Intra-state GST categories must have 0 IGST bps.");

        if (treatment == GstTreatment.InterState && (item.CgstBps != 0 || item.SgstBps != 0))
            throw new ArgumentException("Inter-state GST categories must have 0 CGST and SGST bps.");

        return new SaveOutletTaxPolicyItem(
            category,
            ToDbTreatment(treatment),
            ToDbPriceMode(priceMode),
            item.CgstBps,
            item.SgstBps,
            item.IgstBps,
            item.IsApproved);
    }

    public static IReadOnlyList<SaveOutletTaxPolicyItem> BuildDefaults(
        string? gstScheme,
        string? taxMode,
        IEnumerable<string>? menuCategories = null)
    {
        var scheme = string.Equals(gstScheme?.Trim(), "composition", StringComparison.OrdinalIgnoreCase)
            ? "composition"
            : "regular";
        var mode = string.Equals(taxMode?.Trim(), "exclusive", StringComparison.OrdinalIgnoreCase)
            ? "exclusive"
            : "inclusive";

        var categories = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { "food", "beverage", "exempt" };
        if (menuCategories is not null)
        {
            foreach (var raw in menuCategories)
            {
                var normalized = raw?.Trim().ToLowerInvariant();
                if (!string.IsNullOrEmpty(normalized) && CategoryPattern.IsMatch(normalized))
                    categories.Add(normalized);
            }
        }

        var list = new List<SaveOutletTaxPolicyItem>();
        foreach (var category in categories.OrderBy(c => c, StringComparer.Ordinal))
        {
            if (category == "exempt" || scheme == "composition")
            {
                list.Add(new SaveOutletTaxPolicyItem(category, "exempt", mode, 0, 0, 0, true));
            }
            else
            {
                // Standard 5% Indian restaurant GST split equally between CGST (2.5%) and SGST (2.5%).
                list.Add(new SaveOutletTaxPolicyItem(category, "intra_state", mode, 250, 250, 0, true));
            }
        }
        return list;
    }
}
