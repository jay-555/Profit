using HospitalityOS.Application.Billing;
using Microsoft.Extensions.Configuration;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed class OutletTaxPolicyRepository(IConfiguration configuration) : IOutletTaxPolicyRepository
{
    private string ConnectionString =>
        configuration.GetConnectionString("DefaultConnection")
        ?? throw new InvalidOperationException("DefaultConnection required.");

    public async Task<OutletTaxPolicyOverviewDto?> GetAsync(Guid tenantId, Guid outletId, CancellationToken ct = default)
    {
        await using var db = new NpgsqlConnection(ConnectionString);
        await db.OpenAsync(ct);
        return await LoadOverviewAsync(db, null, tenantId, outletId, ct);
    }

    public async Task<IReadOnlyList<MenuTaxCategoryDto>> GetMenuCategoriesAsync(Guid tenantId, CancellationToken ct = default)
    {
        await using var db = new NpgsqlConnection(ConnectionString);
        await db.OpenAsync(ct);

        var outlets = new List<Guid>();
        await using (var cmd = new NpgsqlCommand(
            "SELECT id FROM public.outlets WHERE tenant_id = @tenant AND is_active ORDER BY name, id", db))
        {
            cmd.Parameters.AddWithValue("tenant", tenantId);
            await using var reader = await cmd.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct)) outlets.Add(reader.GetGuid(0));
        }

        var rules = new List<(Guid Outlet, OutletTaxRules Rules)>();
        foreach (var outlet in outlets)
            rules.Add((outlet, await OutletTaxRules.LoadAsync(db, null, configuration, tenantId, outlet, ct)));

        return (await ReadMenuCategoriesAsync(db, null, tenantId, ct))
            .Concat(rules.SelectMany(x => x.Rules.Categories))
            .Select(name => name.ToLowerInvariant())
            .Distinct()
            .Order(StringComparer.Ordinal)
            .Select(name => new MenuTaxCategoryDto(
                name, rules.Where(x => x.Rules.Find(name) is null).Select(x => x.Outlet).ToArray()))
            .ToArray();
    }

    public async Task<OutletTaxPolicyOverviewDto?> SaveAsync(
        Guid tenantId,
        Guid outletId,
        Guid actorId,
        SaveOutletTaxPoliciesRequest request,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        if (request.Policies is null || request.Policies.Count > 50)
            throw new ArgumentException("Provide up to 50 tax category policies.");

        var normalized = request.Policies
            .Select(OutletTaxPolicyRules.NormalizeAndValidate)
            .ToArray();

        if (normalized.Select(x => x.TaxCategory).Distinct(StringComparer.Ordinal).Count() != normalized.Length)
            throw new ArgumentException("Duplicate tax categories are not permitted.");

        await using var db = new NpgsqlConnection(ConnectionString);
        await db.OpenAsync(ct);
        await using var tx = await db.BeginNamedTransactionAsync(ct);

        if (!await LockActiveOutletAsync(db, tx, tenantId, outletId, ct))
            return null;

        // Only what differs is written, so the activity log shows which rate changed and not every rate again.
        await using (var deleteCmd = new NpgsqlCommand(
            "DELETE FROM public.outlet_tax_policies WHERE tenant_id = @tenant AND outlet_id = @outlet AND tax_category <> ALL(@categories)",
            db, tx))
        {
            deleteCmd.Parameters.AddWithValue("tenant", tenantId);
            deleteCmd.Parameters.AddWithValue("outlet", outletId);
            deleteCmd.Parameters.AddWithValue("categories", normalized.Select(x => x.TaxCategory).ToArray());
            await deleteCmd.ExecuteNonQueryAsync(ct);
        }

        foreach (var item in normalized)
        {
            await using var insertCmd = new NpgsqlCommand("""
                INSERT INTO public.outlet_tax_policies AS saved (
                    tenant_id, outlet_id, tax_category, treatment, price_mode,
                    cgst_bps, sgst_bps, igst_bps, is_approved, updated_by, updated_at)
                VALUES (
                    @tenant, @outlet, @category, @treatment, @priceMode,
                    @cgst, @sgst, @igst, @approved, @actor, now())
                ON CONFLICT (tenant_id, outlet_id, tax_category) DO UPDATE SET
                    treatment = excluded.treatment, price_mode = excluded.price_mode, cgst_bps = excluded.cgst_bps,
                    sgst_bps = excluded.sgst_bps, igst_bps = excluded.igst_bps, is_approved = excluded.is_approved,
                    updated_by = excluded.updated_by, updated_at = excluded.updated_at
                WHERE (saved.treatment, saved.price_mode, saved.cgst_bps, saved.sgst_bps, saved.igst_bps, saved.is_approved)
                    IS DISTINCT FROM (excluded.treatment, excluded.price_mode, excluded.cgst_bps, excluded.sgst_bps,
                        excluded.igst_bps, excluded.is_approved)
                """, db, tx);
            insertCmd.Parameters.AddWithValue("tenant", tenantId);
            insertCmd.Parameters.AddWithValue("outlet", outletId);
            insertCmd.Parameters.AddWithValue("category", item.TaxCategory);
            insertCmd.Parameters.AddWithValue("treatment", item.Treatment);
            insertCmd.Parameters.AddWithValue("priceMode", item.PriceMode);
            insertCmd.Parameters.AddWithValue("cgst", item.CgstBps);
            insertCmd.Parameters.AddWithValue("sgst", item.SgstBps);
            insertCmd.Parameters.AddWithValue("igst", item.IgstBps);
            insertCmd.Parameters.AddWithValue("approved", item.IsApproved);
            insertCmd.Parameters.AddWithValue("actor", actorId);
            await insertCmd.ExecuteNonQueryAsync(ct);
        }

        var overview = await LoadOverviewAsync(db, tx, tenantId, outletId, ct);
        await tx.CommitAsync(ct);
        return overview;
    }

    public async Task<OutletTaxPolicyOverviewDto?> ApplyDefaultsAsync(
        Guid tenantId,
        Guid outletId,
        Guid actorId,
        CancellationToken ct = default)
    {
        await using var db = new NpgsqlConnection(ConnectionString);
        await db.OpenAsync(ct);
        var current = await LoadOverviewAsync(db, null, tenantId, outletId, ct);
        if (current is null) return null;

        var defaults = OutletTaxPolicyRules.BuildDefaults(
            current.GstScheme,
            current.TaxMode,
            current.MenuTaxCategories);

        return await SaveAsync(tenantId, outletId, actorId, new SaveOutletTaxPoliciesRequest(defaults), ct);
    }

    private static async Task<bool> LockActiveOutletAsync(
        NpgsqlConnection db,
        NpgsqlTransaction tx,
        Guid tenantId,
        Guid outletId,
        CancellationToken ct)
    {
        await using var cmd = new NpgsqlCommand("""
            SELECT 1
            FROM public.outlets o
            JOIN public.tenants t ON t.id = o.tenant_id
            WHERE o.id = @outlet AND o.tenant_id = @tenant AND o.is_active AND t.is_active
            FOR UPDATE OF o
            """, db, tx);
        cmd.Parameters.AddWithValue("tenant", tenantId);
        cmd.Parameters.AddWithValue("outlet", outletId);
        return await cmd.ExecuteScalarAsync(ct) is not null;
    }

    private static async Task<OutletTaxPolicyOverviewDto?> LoadOverviewAsync(
        NpgsqlConnection db,
        NpgsqlTransaction? tx,
        Guid tenantId,
        Guid outletId,
        CancellationToken ct)
    {
        string outletName;
        string gstScheme;
        string taxMode;
        string? invoicePrefix;
        string? gstin;

        await using (var outletCmd = new NpgsqlCommand("""
            SELECT o.name,
                   COALESCE(NULLIF(btrim(o.gst_scheme), ''), 'regular'),
                   COALESCE(NULLIF(btrim(o.tax_mode), ''), 'inclusive'),
                   NULLIF(btrim(o.invoice_prefix), ''),
                   NULLIF(btrim(o.gst_number), '')
            FROM public.outlets o
            JOIN public.tenants t ON t.id = o.tenant_id
            WHERE o.id = @outlet AND o.tenant_id = @tenant AND o.is_active AND t.is_active
            """, db, tx))
        {
            outletCmd.Parameters.AddWithValue("tenant", tenantId);
            outletCmd.Parameters.AddWithValue("outlet", outletId);
            await using var rd = await outletCmd.ExecuteReaderAsync(ct);
            if (!await rd.ReadAsync(ct)) return null;
            outletName = rd.GetString(0);
            gstScheme = rd.GetString(1);
            taxMode = rd.GetString(2);
            invoicePrefix = rd.IsDBNull(3) ? null : rd.GetString(3);
            gstin = rd.IsDBNull(4) ? null : rd.GetString(4);
        }

        var policies = new List<OutletTaxPolicyDto>();
        try
        {
            await using var policyCmd = new NpgsqlCommand("""
                SELECT tax_category, treatment, price_mode, cgst_bps, sgst_bps, igst_bps, is_approved, updated_at
                FROM public.outlet_tax_policies
                WHERE tenant_id = @tenant AND outlet_id = @outlet
                ORDER BY tax_category
                """, db, tx);
            policyCmd.Parameters.AddWithValue("tenant", tenantId);
            policyCmd.Parameters.AddWithValue("outlet", outletId);
            await using var rd = await policyCmd.ExecuteReaderAsync(ct);
            while (await rd.ReadAsync(ct))
            {
                policies.Add(new OutletTaxPolicyDto(
                    rd.GetString(0),
                    rd.GetString(1),
                    rd.GetString(2),
                    rd.GetInt32(3),
                    rd.GetInt32(4),
                    rd.GetInt32(5),
                    rd.GetBoolean(6),
                    rd.GetFieldValue<DateTimeOffset>(7)));
            }
        }
        catch (PostgresException ex) when (ex.SqlState == "42P01")
        {
            // Table not migrated yet.
        }

        var categories = await ReadMenuCategoriesAsync(db, tx, tenantId, ct);

        return new OutletTaxPolicyOverviewDto(
            outletId,
            outletName,
            gstScheme,
            taxMode,
            invoicePrefix,
            gstin,
            policies,
            categories);
    }

    private static async Task<List<string>> ReadMenuCategoriesAsync(
        NpgsqlConnection db, NpgsqlTransaction? tx, Guid tenantId, CancellationToken ct)
    {
        var categories = new List<string>();
        try
        {
            await using var cmd = new NpgsqlCommand("""
                SELECT DISTINCT LOWER(btrim(tax_category))
                FROM public.menu_items
                WHERE tenant_id = @tenant AND btrim(tax_category) <> ''
                ORDER BY 1
                """, db, tx);
            cmd.Parameters.AddWithValue("tenant", tenantId);
            await using var reader = await cmd.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct)) categories.Add(reader.GetString(0));
        }
        catch (PostgresException ex) when (ex.SqlState == "42P01")
        {
            // Table not migrated yet.
        }

        if (categories.Count == 0) categories.Add("food");
        return categories;
    }
}
