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
        if (string.IsNullOrWhiteSpace(code) || code.Length > 32) return false;
        await using (var exists = new NpgsqlCommand("SELECT to_regclass('public.restaurant_coupons') IS NOT NULL", c, tx))
            if (await exists.ExecuteScalarAsync(ct) is not true) return false;
        await using var cmd = new NpgsqlCommand("""
            SELECT 1 FROM public.restaurant_coupons
            WHERE tenant_id=@tenant AND outlet_id=@outlet AND upper(code)=upper(btrim(@code)) AND active
              AND kind=@kind AND value=@value AND min_subtotal_minor<=@subtotal
            """, c, tx);
        cmd.Parameters.AddWithValue("tenant", scope.TenantId);
        cmd.Parameters.AddWithValue("outlet", scope.OutletId);
        cmd.Parameters.AddWithValue("code", code);
        cmd.Parameters.AddWithValue("kind", discount.Kind == DiscountKind.Fixed ? "fixed" : "percentage");
        cmd.Parameters.AddWithValue("value", discount.Value);
        cmd.Parameters.AddWithValue("subtotal", subtotalMinor);
        return await cmd.ExecuteScalarAsync(ct) is not null;
    }

    /// <summary>Null when the discount may be given, else the error code for the cashier.</summary>
    private static async Task<string?> DiscountBlockerAsync(NpgsqlConnection c, NpgsqlTransaction tx, BillingScope scope,
        BillingRules rules, DiscountRule? discount, CheckoutCalculation checkout, string? couponCode, CancellationToken ct)
    {
        if (discount is null || checkout.DiscountMinor == 0) return null;
        if (DiscountLimitPolicy.WithinCashierLimit(rules, checkout.DiscountMinor, checkout.EnteredSubtotalMinor)) return null;
        if (await CouponMatchesAsync(c, tx, scope, couponCode, discount, checkout.EnteredSubtotalMinor, ct)) return null;
        return await MayGiveAnyDiscountAsync(c, tx, scope, ct) ? null : "discount_over_limit";
    }
}
