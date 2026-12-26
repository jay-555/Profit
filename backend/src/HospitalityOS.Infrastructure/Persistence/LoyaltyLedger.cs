using HospitalityOS.Application.Billing;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

/// <summary>
/// Writes customer_loyalty_entries inside the caller's transaction, so points and money always agree. Every write locks the
/// customer first and reads after it, so tills in different outlets take turns. Does nothing before customer_loyalty.sql is applied.
/// </summary>
internal static class LoyaltyLedger
{
    public static async Task<bool> ReadyAsync(NpgsqlConnection c, NpgsqlTransaction? tx, CancellationToken ct)
    {
        await using var cmd = new NpgsqlCommand("SELECT to_regclass('public.customer_loyalty_entries') IS NOT NULL", c, tx);
        return await cmd.ExecuteScalarAsync(ct) is true;
    }

    /// <summary>The restaurant's rules, or null when it does not exist. to_jsonb reads the columns by name, so an older database answers Unavailable.</summary>
    public static async Task<LoyaltyRules?> ReadRulesAsync(NpgsqlConnection c, NpgsqlTransaction? tx, Guid tenant, CancellationToken ct)
    {
        await using var cmd = new NpgsqlCommand("""
            SELECT (j->>'loyalty_enabled')::boolean, (j->>'loyalty_spend_per_point_minor')::bigint
            FROM public.tenants t CROSS JOIN LATERAL to_jsonb(t) j WHERE t.id=@tenant
            """, c, tx);
        cmd.Parameters.AddWithValue("tenant", tenant);
        await using var reader = await cmd.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct)) return null;
        return reader.IsDBNull(0) || reader.IsDBNull(1) ? LoyaltyRules.Unavailable : new(reader.GetBoolean(0), reader.GetInt64(1));
    }

    public static async Task<long> BalanceAsync(NpgsqlConnection c, NpgsqlTransaction tx, Guid tenant, Guid customer, CancellationToken ct)
    {
        await using var cmd = new NpgsqlCommand(
            "SELECT COALESCE(sum(points),0)::bigint FROM public.customer_loyalty_entries WHERE tenant_id=@tenant AND customer_id=@customer", c, tx);
        cmd.Parameters.AddWithValue("tenant", tenant);
        cmd.Parameters.AddWithValue("customer", customer);
        return (long)(await cmd.ExecuteScalarAsync(ct))!;
    }

    /// <summary>
    /// Adds the points of a bill that was just settled. Nothing is added when points are off, without a customer, or for a
    /// Swiggy or Zomato order. Repeating a settlement adds nothing.
    /// </summary>
    public static async Task EarnAsync(NpgsqlTransaction tx, BillingScope scope, Guid bill, CancellationToken ct)
    {
        var c = tx.Connection!;
        if (!await ReadyAsync(c, tx, ct)) return;
        if (await ReadRulesAsync(c, tx, scope.TenantId, ct) is not { Enabled: true } rules) return;
        if (await LockBillCustomerAsync(c, tx, scope.TenantId, scope.OutletId, bill, ct) is not { } customer) return;
        var points = LoyaltyPoints.Earned(await ReadBillAsync(c, tx, bill, ct), rules.SpendPerPointMinor);
        if (points == 0) return;
        await using var add = new NpgsqlCommand("""
            INSERT INTO public.customer_loyalty_entries(tenant_id,customer_id,outlet_id,bill_id,kind,points,spend_per_point_minor,actor)
            VALUES(@tenant,@customer,@outlet,@bill,'earned',@points,@rate,@actor)
            ON CONFLICT (bill_id,kind) WHERE kind IN ('earned','used') DO NOTHING
            """, c, tx);
        add.Parameters.AddWithValue("tenant", scope.TenantId);
        add.Parameters.AddWithValue("customer", customer);
        add.Parameters.AddWithValue("outlet", scope.OutletId);
        add.Parameters.AddWithValue("bill", bill);
        add.Parameters.AddWithValue("points", points);
        add.Parameters.AddWithValue("rate", rules.SpendPerPointMinor);
        add.Parameters.AddWithValue("actor", scope.ActorId);
        await add.ExecuteNonQueryAsync(ct);
    }

    /// <summary>
    /// After an approved void, comp or refund, takes back the points the bill no longer deserves, at the rate it earned them.
    /// Works also after the owner turns points off. The balance may go below zero when the points were already used.
    /// </summary>
    public static async Task CorrectAsync(NpgsqlTransaction tx, BillingScope scope, Guid bill, CancellationToken ct)
    {
        var c = tx.Connection!;
        if (!await ReadyAsync(c, tx, ct)) return;
        if (await LockBillCustomerAsync(c, tx, scope.TenantId, scope.OutletId, bill, ct) is not { } customer) return;
        long rate, net;
        await using (var read = new NpgsqlCommand("""
            SELECT max(spend_per_point_minor), COALESCE(sum(points),0)::bigint FROM public.customer_loyalty_entries
            WHERE bill_id=@bill AND kind IN ('earned','taken_back')
            """, c, tx))
        {
            read.Parameters.AddWithValue("bill", bill);
            await using var reader = await read.ExecuteReaderAsync(ct);
            await reader.ReadAsync(ct);
            if (reader.IsDBNull(0)) return;
            (rate, net) = (reader.GetInt64(0), reader.GetInt64(1));
        }
        var excess = net - LoyaltyPoints.Earned(await ReadBillAsync(c, tx, bill, ct), rate);
        if (excess <= 0) return;
        await using var take = new NpgsqlCommand("""
            INSERT INTO public.customer_loyalty_entries(tenant_id,customer_id,outlet_id,bill_id,kind,points,actor)
            VALUES(@tenant,@customer,@outlet,@bill,'taken_back',@points,@actor)
            """, c, tx);
        take.Parameters.AddWithValue("tenant", scope.TenantId);
        take.Parameters.AddWithValue("customer", customer);
        take.Parameters.AddWithValue("outlet", scope.OutletId);
        take.Parameters.AddWithValue("bill", bill);
        take.Parameters.AddWithValue("points", -excess);
        take.Parameters.AddWithValue("actor", scope.ActorId);
        await take.ExecuteNonQueryAsync(ct);
    }

    /// <summary>Clears the balance of a customer who is being erased. The caller holds the customer's lock.</summary>
    public static async Task EraseAsync(NpgsqlConnection c, NpgsqlTransaction tx, Guid tenant, Guid customer, Guid actor, CancellationToken ct)
    {
        if (!await ReadyAsync(c, tx, ct)) return;
        await using var clear = new NpgsqlCommand("""
            INSERT INTO public.customer_loyalty_entries(tenant_id,customer_id,kind,points,actor)
            SELECT @tenant,@customer,'erased',-sum(points),@actor FROM public.customer_loyalty_entries
            WHERE tenant_id=@tenant AND customer_id=@customer HAVING sum(points)<>0
            """, c, tx);
        clear.Parameters.AddWithValue("tenant", tenant);
        clear.Parameters.AddWithValue("customer", customer);
        clear.Parameters.AddWithValue("actor", actor);
        await clear.ExecuteNonQueryAsync(ct);
    }

    /// <summary>Locks the bill's customer. Null when the bill has none, was a Swiggy or Zomato order, or the customer was erased.</summary>
    private static async Task<Guid?> LockBillCustomerAsync(NpgsqlConnection c, NpgsqlTransaction tx, Guid tenant, Guid outlet, Guid bill, CancellationToken ct)
    {
        await using var cmd = new NpgsqlCommand("""
            SELECT rc.id FROM public.restaurant_bills b
            JOIN public.restaurant_customers rc ON rc.id=b.customer_id AND rc.tenant_id=b.tenant_id
            LEFT JOIN public.restaurant_orders o ON o.id=b.order_id
            LEFT JOIN public.dining_sessions s ON s.id=COALESCE(b.session_id,o.session_id)
            WHERE b.id=@bill AND b.tenant_id=@tenant AND b.outlet_id=@outlet AND rc.erased_at IS NULL
              AND to_jsonb(s)->>'channel' IS NULL
            FOR NO KEY UPDATE OF rc
            """, c, tx);
        cmd.Parameters.AddWithValue("tenant", tenant);
        cmd.Parameters.AddWithValue("outlet", outlet);
        cmd.Parameters.AddWithValue("bill", bill);
        return await cmd.ExecuteScalarAsync(ct) as Guid?;
    }

    private static async Task<LoyaltyBill> ReadBillAsync(NpgsqlConnection c, NpgsqlTransaction tx, Guid bill, CancellationToken ct)
    {
        await using var cmd = new NpgsqlCommand("""
            SELECT b.taxable_minor, b.total_minor,
              (SELECT COALESCE(sum(p.amount_minor),0)::bigint FROM public.restaurant_bill_payments p WHERE p.bill_id=b.id AND p.method='due'),
              (SELECT COALESCE(sum(x.amount_minor),0)::bigint FROM public.restaurant_financial_corrections x
               WHERE x.bill_id=b.id AND x.status='approved' AND x.kind IN ('void','comp')),
              (SELECT COALESCE(sum(x.amount_minor),0)::bigint FROM public.restaurant_financial_corrections x
               JOIN public.restaurant_bill_payments p ON p.id=x.payment_id AND p.method<>'due'
               WHERE x.bill_id=b.id AND x.status='approved' AND x.kind='refund')
            FROM public.restaurant_bills b WHERE b.id=@bill
            """, c, tx);
        cmd.Parameters.AddWithValue("bill", bill);
        await using var reader = await cmd.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct)) throw new InvalidOperationException("Bill missing for loyalty points.");
        return new(reader.GetInt64(0), reader.GetInt64(1), reader.GetInt64(2), reader.GetInt64(3), reader.GetInt64(4));
    }
}
