using HospitalityOS.Application.Billing;
using Microsoft.Extensions.Configuration;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

/// <summary>
/// The GST rules a bill at one outlet uses. Rules saved in Billing setup win; the server's Billing:Policies settings
/// apply only while the outlet has saved none.
/// </summary>
internal sealed class OutletTaxRules
{
    private readonly IReadOnlyDictionary<string, GstPolicy> approved;

    /// <summary>False when the outlet has neither saved rules nor approved server settings.</summary>
    public bool IsConfigured { get; }

    public bool AreSaved { get; }

    private OutletTaxRules(bool isConfigured, bool areSaved, IReadOnlyDictionary<string, GstPolicy> approved) =>
        (IsConfigured, AreSaved, this.approved) = (isConfigured, areSaved, approved);

    public IEnumerable<string> Categories => approved.Keys;

    public GstPolicy? Find(string category) => approved.GetValueOrDefault(category.Trim());

    public static async Task<OutletTaxRules> LoadAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction? transaction,
        IConfiguration configuration,
        Guid tenantId,
        Guid outletId,
        CancellationToken ct)
    {
        var (hasRows, saved) = await ReadSavedAsync(connection, transaction, tenantId, outletId, ct);
        return hasRows ? new(true, true, saved) : FromSettings(configuration.GetSection($"Billing:Policies:{tenantId:D}:{outletId:D}"));
    }

    private static OutletTaxRules FromSettings(IConfiguration policy)
    {
        var approved = new Dictionary<string, GstPolicy>(StringComparer.OrdinalIgnoreCase);
        if (!string.Equals(policy["Approved"], "true", StringComparison.OrdinalIgnoreCase))
            return new(false, false, approved);

        foreach (var section in policy.GetSection("Categories").GetChildren())
        {
            if (Enum.TryParse<GstTreatment>(section["Treatment"], true, out var treatment) &&
                Enum.TryParse<GstPriceMode>(section["PriceMode"], true, out var mode) &&
                int.TryParse(section["CgstBps"], out var cgst) &&
                int.TryParse(section["SgstBps"], out var sgst) &&
                int.TryParse(section["IgstBps"], out var igst))
                approved[section.Key] = new(treatment, mode, cgst, sgst, igst);
        }
        return new(true, false, approved);
    }

    private static async Task<(bool HasRows, Dictionary<string, GstPolicy> Approved)> ReadSavedAsync(
        NpgsqlConnection connection, NpgsqlTransaction? transaction, Guid tenantId, Guid outletId, CancellationToken ct)
    {
        var approved = new Dictionary<string, GstPolicy>(StringComparer.OrdinalIgnoreCase);
        // Asked first because a query on a missing table would abort the caller's transaction.
        await using (var exists = new NpgsqlCommand(
            "SELECT to_regclass('public.outlet_tax_policies') IS NOT NULL", connection, transaction))
            if (await exists.ExecuteScalarAsync(ct) is not true) return (false, approved);

        await using var cmd = new NpgsqlCommand("""
            SELECT tax_category, treatment, price_mode, cgst_bps, sgst_bps, igst_bps, is_approved
            FROM public.outlet_tax_policies
            WHERE tenant_id = @tenant AND outlet_id = @outlet
            """, connection, transaction);
        cmd.Parameters.AddWithValue("tenant", tenantId);
        cmd.Parameters.AddWithValue("outlet", outletId);
        await using var reader = await cmd.ExecuteReaderAsync(ct);
        var hasRows = false;
        while (await reader.ReadAsync(ct))
        {
            hasRows = true;
            if (reader.GetBoolean(6) &&
                OutletTaxPolicyRules.TryParseTreatment(reader.GetString(1), out var treatment) &&
                OutletTaxPolicyRules.TryParsePriceMode(reader.GetString(2), out var mode))
                approved[reader.GetString(0).Trim()] =
                    new(treatment, mode, reader.GetInt32(3), reader.GetInt32(4), reader.GetInt32(5));
        }
        return (hasRows, approved);
    }
}
