using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Domain.Constants;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed partial class BillingRepository
{
    // to_jsonb reads the columns by name, so a database without the bill rules update answers with today's behaviour
    // instead of failing the bill.
    public const string RulesSql = """
        SELECT j->'bill_round_to_rupee', j->'cashier_discount_limit_bps', j->'cashier_discount_cap_minor', j->'bill_dues_enabled'
        FROM public.tenants t CROSS JOIN LATERAL to_jsonb(t) j WHERE t.id=@tenant
        """;

    public static BillingRules ReadRules(NpgsqlDataReader reader)
    {
        bool? dues = reader.FieldCount > 3 && !reader.IsDBNull(3) ? reader.GetString(3) == "true" : null;
        if (reader.IsDBNull(0) || reader.IsDBNull(1)) return BillingRules.Legacy with { DuesEnabled = dues };
        var cap = reader.IsDBNull(2) ? null : reader.GetString(2);
        var rules = new BillingRules(reader.GetString(0) == "true", int.Parse(reader.GetString(1)),
            cap is null or "null" ? null : long.Parse(cap), DuesEnabled: dues);
        return rules.Valid ? rules : throw new InvalidOperationException("Invalid bill rules.");
    }

    private static async Task<BillingRules> LoadRulesAsync(NpgsqlConnection c, NpgsqlTransaction tx, Guid tenant, CancellationToken ct)
    {
        await using var cmd = new NpgsqlCommand(RulesSql, c, tx);
        cmd.Parameters.AddWithValue("tenant", tenant);
        await using var reader = await cmd.ExecuteReaderAsync(ct);
        return await reader.ReadAsync(ct) ? ReadRules(reader) : BillingRules.Legacy;
    }

    /// <summary>Owners, and roles granted discounts:apply, may give any discount. Everyone else stays inside the cashier limit.</summary>
    private static async Task<bool> MayGiveAnyDiscountAsync(NpgsqlConnection c, NpgsqlTransaction tx, BillingScope scope, CancellationToken ct)
    {
        foreach (var permission in new[] { Permissions.TenantManage, Permissions.DiscountsApply })
        {
            await tx.SaveAsync("discount_right", ct);
            try
            {
                await LiveDiningRepository.Authorize(c, tx, scope.TenantId, scope.OutletId, scope.ActorId, permission, ct);
                await tx.ReleaseAsync("discount_right", ct);
                return true;
            }
            catch (LiveDiningAccessException)
            {
                await tx.RollbackAsync("discount_right", ct);
            }
        }
        return false;
    }

    /// <summary>An active coupon of this outlet that gives exactly this discount on this subtotal.</summary>
    private static async Task<bool> CouponMatchesAsync(NpgsqlConnection c, NpgsqlTransaction tx, BillingScope scope,
        string? code, DiscountRule discount, long subtotalMinor, CancellationToken ct)
    {
        if (CouponCodes.Normalize(code) is not { } normalized) return false;
        await using (var exists = new NpgsqlCommand("SELECT to_regclass('public.restaurant_coupons') IS NOT NULL", c, tx))
            if (await exists.ExecuteScalarAsync(ct) is not true) return false;
        await using var cmd = new NpgsqlCommand("""
            SELECT 1 FROM public.restaurant_coupons
            WHERE tenant_id=@tenant AND outlet_id=@outlet AND upper(code)=@code AND active
              AND kind=@kind AND value=@value AND min_subtotal_minor<=@subtotal
            """, c, tx);
        cmd.Parameters.AddWithValue("tenant", scope.TenantId);
        cmd.Parameters.AddWithValue("outlet", scope.OutletId);
        cmd.Parameters.AddWithValue("code", normalized);
        cmd.Parameters.AddWithValue("kind", discount.Kind == DiscountKind.Fixed ? "fixed" : "percentage");
        cmd.Parameters.AddWithValue("value", discount.Value);
        cmd.Parameters.AddWithValue("subtotal", subtotalMinor);
        return await cmd.ExecuteScalarAsync(ct) is not null;
    }

    /// <summary>
    /// When a coupon code is sent, it must be an active outlet coupon that matches the discount and the bill minimum.
    /// Owner coupons skip the cashier limit. Null when the discount may be given, else the error code.
    /// </summary>
    private static async Task<string?> CouponBlockerAsync(NpgsqlConnection c, NpgsqlTransaction tx, BillingScope scope,
        string? couponCode, DiscountRule? discount, long subtotalMinor, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(couponCode)) return null;
        if (CouponCodes.Normalize(couponCode) is not { } normalized) return "coupon_invalid";
        if (discount is null) return "coupon_mismatch";
        await using (var exists = new NpgsqlCommand("SELECT to_regclass('public.restaurant_coupons') IS NOT NULL", c, tx))
            if (await exists.ExecuteScalarAsync(ct) is not true) return "coupons_unavailable";
        await using var cmd = new NpgsqlCommand("""
            SELECT kind, value, min_subtotal_minor, active FROM public.restaurant_coupons
            WHERE tenant_id=@tenant AND outlet_id=@outlet AND upper(code)=@code
            """, c, tx);
        cmd.Parameters.AddWithValue("tenant", scope.TenantId);
        cmd.Parameters.AddWithValue("outlet", scope.OutletId);
        cmd.Parameters.AddWithValue("code", normalized);
        await using var reader = await cmd.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct)) return "coupon_not_found";
        if (!reader.GetBoolean(3)) return "coupon_inactive";
        if (reader.GetInt64(2) > subtotalMinor) return "coupon_below_minimum";
        var kind = discount.Kind == DiscountKind.Fixed ? "fixed" : "percentage";
        if (reader.GetString(0) != kind || reader.GetInt64(1) != discount.Value) return "coupon_mismatch";
        return null;
    }

    /// <summary>Null when the discount may be given, else the error code for the cashier.</summary>
    private static async Task<string?> DiscountBlockerAsync(NpgsqlConnection c, NpgsqlTransaction tx, BillingScope scope,
        BillingRules rules, DiscountRule? discount, CheckoutCalculation checkout, string? couponCode, CancellationToken ct)
    {
        if (await CouponBlockerAsync(c, tx, scope, couponCode, discount, checkout.EnteredSubtotalMinor, ct) is { } coupon)
            return coupon;
        if (discount is null || checkout.DiscountMinor == 0) return null;
        if (!string.IsNullOrWhiteSpace(couponCode)) return null;
        if (DiscountLimitPolicy.WithinCashierLimit(rules, checkout.DiscountMinor, checkout.EnteredSubtotalMinor)) return null;
        if (await CouponMatchesAsync(c, tx, scope, couponCode, discount, checkout.EnteredSubtotalMinor, ct)) return null;
        return await MayGiveAnyDiscountAsync(c, tx, scope, ct) ? null : "discount_over_limit";
    }

    private sealed record TagOffer(Guid Id, string Name, SessionDiscount Discount);

    /// <summary>
    /// The discounts this visit's customer gets from their tags on this subtotal, or only that of one tag when it is named.
    /// Empty without a customer, and on a database without customer_tag_discounts.sql.
    /// </summary>
    private static async Task<IReadOnlyList<TagOffer>> TagOffersAsync(NpgsqlConnection c, NpgsqlTransaction tx, BillingScope scope,
        Guid session, Guid? tag, long subtotalMinor, CancellationToken ct)
    {
        await using (var exists = new NpgsqlCommand("SELECT to_regclass('public.customer_tag_links') IS NOT NULL", c, tx))
            if (await exists.ExecuteScalarAsync(ct) is not true) return [];
        await using var cmd = new NpgsqlCommand("""
            SELECT t.id, t.name, j->>'discount_kind', (j->>'discount_value')::bigint
            FROM public.dining_session_customers sc
            JOIN public.customer_tag_links l ON l.customer_id=sc.customer_id AND l.tenant_id=sc.tenant_id
            JOIN public.customer_tags t ON t.id=l.tag_id AND t.tenant_id=l.tenant_id
            CROSS JOIN LATERAL to_jsonb(t) j
            WHERE sc.session_id=@session AND sc.tenant_id=@tenant AND sc.outlet_id=@outlet
              AND (@tag IS NULL OR t.id=@tag)
              AND j->>'discount_kind' IS NOT NULL AND (j->>'discount_min_subtotal_minor')::bigint<=@subtotal
            ORDER BY lower(t.name)
            """, c, tx);
        cmd.Parameters.AddWithValue("session", session);
        cmd.Parameters.AddWithValue("tenant", scope.TenantId);
        cmd.Parameters.AddWithValue("outlet", scope.OutletId);
        cmd.Parameters.AddWithValue("tag", NpgsqlTypes.NpgsqlDbType.Uuid, (object?)tag ?? DBNull.Value);
        cmd.Parameters.AddWithValue("subtotal", subtotalMinor);
        var offers = new List<TagOffer>();
        await using var reader = await cmd.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
        {
            // A rupee discount never takes more than the bill.
            var discount = reader.GetString(2) == "fixed"
                ? new SessionDiscount(DiscountKind.Fixed, Math.Min(reader.GetInt64(3), subtotalMinor))
                : new SessionDiscount(DiscountKind.Percentage, reader.GetInt64(3));
            if (ToRule(discount) is not null) offers.Add(new(reader.GetGuid(0), reader.GetString(1), discount));
        }
        return offers;
    }
}
