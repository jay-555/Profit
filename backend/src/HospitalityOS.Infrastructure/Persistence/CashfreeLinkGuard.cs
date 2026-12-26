using HospitalityOS.Application.Billing;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

internal static class CashfreeLinkGuard
{
    internal static CashfreeOnboardingException Conflict() =>
        new(409, "This merchant or restaurant already has a different connection. Refresh the account status before retrying.");

    internal static async Task CheckAsync(NpgsqlTransaction tx, Guid tenantId, string merchant, bool oauth, CancellationToken ct)
    {
        // Serialize both linking paths before checking ownership across the existing tables.
        await using var guard = new NpgsqlCommand("""
            SELECT pg_advisory_xact_lock(31852,hashtext(@tenant::text)),
                   pg_advisory_xact_lock(31853,hashtext(@merchant))
            """, tx.Connection!, tx);
        guard.Parameters.AddWithValue("tenant",tenantId);
        guard.Parameters.AddWithValue("merchant",merchant);
        await guard.ExecuteNonQueryAsync(ct);
        guard.CommandText = """
            SELECT EXISTS (
                SELECT FROM public.payment_connections WHERE mode='cashfree_sandbox'
                  AND ((tenant_id=@tenant AND (merchant<>@merchant OR auth_type<>@auth))
                    OR (tenant_id<>@tenant AND merchant=@merchant))
                UNION ALL
                SELECT FROM public.cashfree_oauth_connections WHERE environment='sandbox' AND active
                  AND (merchant_id=@merchant OR tenant_id=@tenant)
                  AND NOT (@oauth AND merchant_id=@merchant AND tenant_id=@tenant)
                UNION ALL
                SELECT FROM public.cashfree_partner_merchants WHERE environment='sandbox'
                  AND ((merchant_id=@merchant AND (tenant_id<>@tenant OR @oauth))
                    OR (@oauth AND tenant_id=@tenant AND onboarding_status IN ('active','creating')))
            )
            """;
        guard.Parameters.AddWithValue("oauth",oauth);
        guard.Parameters.AddWithValue("auth",oauth ? "cashfree_oauth" : "cashfree_partner");
        if (await guard.ExecuteScalarAsync(ct) is true) throw Conflict();
    }
}
