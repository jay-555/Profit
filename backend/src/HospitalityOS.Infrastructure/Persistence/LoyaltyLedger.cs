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
            SELECT (j->>'loyalty_enabled')::boolean, (j->>'loyalty_spend_per_point_minor')::bigint,
              (j->>'loyalty_point_value_minor')::bigint, (j->>'loyalty_min_redeem_points')::bigint, (j->>'loyalty_max_redeem_bps')::integer
            FROM public.tenants t CROSS JOIN LATERAL to_jsonb(t) j WHERE t.id=@tenant
            """, c, tx);
        cmd.Parameters.AddWithValue("tenant", tenant);
        await using var reader = await cmd.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct)) return null;
        return reader.IsDBNull(0) || reader.IsDBNull(1) ? LoyaltyRules.Unavailable : new(reader.GetBoolean(0), reader.GetInt64(1),
            reader.GetInt64(2), reader.GetInt64(3), reader.GetInt32(4));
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
    /// The rules, customer and balance for the points of an open visit. Null when points are off or not set up, without a customer,
    /// or on a Swiggy or Zomato order. With <paramref name="spend"/> the customer stays locked until the transaction ends, so
    /// two tills cannot use the same points.
    /// </summary>
    public static async Task<(LoyaltyRules Rules, Guid Customer, long Balance)?> VisitAsync(NpgsqlTransaction tx, BillingScope scope,
        Guid session, bool spend, CancellationToken ct)
    {
        var c = tx.Connection!;
        if (!await ReadyAsync(c, tx, ct)) return null;
        if (await ReadRulesAsync(c, tx, scope.TenantId, ct) is not { Enabled: true } rules) return null;
        await using var cmd = new NpgsqlCommand("""
            SELECT rc.id FROM public.dining_session_customers sc
            JOIN public.restaurant_customers rc ON rc.id=sc.customer_id AND rc.tenant_id=sc.tenant_id
            JOIN public.dining_sessions s ON s.id=sc.session_id
            WHERE sc.session_id=@session AND sc.tenant_id=@tenant AND sc.outlet_id=@outlet AND rc.erased_at IS NULL
              AND to_jsonb(s)->>'channel' IS NULL
            """ + (spend ? " FOR NO KEY UPDATE OF rc" : ""), c, tx);
        cmd.Parameters.AddWithValue("tenant", scope.TenantId);
        cmd.Parameters.AddWithValue("outlet", scope.OutletId);
        cmd.Parameters.AddWithValue("session", session);
        if (await cmd.ExecuteScalarAsync(ct) is not Guid customer) return null;
        return (rules, customer, await BalanceAsync(c, tx, scope.TenantId, customer, ct));
    }

    /// <summary>Takes the points off when the bill is issued. The caller checked them under the customer's lock.</summary>
    public static async Task UseAsync(NpgsqlTransaction tx, BillingScope scope, Guid bill, Guid customer, long points, long discountMinor, CancellationToken ct)
    {
        await using var use = new NpgsqlCommand("""
            INSERT INTO public.customer_loyalty_entries(tenant_id,customer_id,outlet_id,bill_id,kind,points,discount_minor,actor)
            VALUES(@tenant,@customer,@outlet,@bill,'used',@points,@discount,@actor)
            """, tx.Connection!, tx);
        use.Parameters.AddWithValue("tenant", scope.TenantId);
        use.Parameters.AddWithValue("customer", customer);
        use.Parameters.AddWithValue("outlet", scope.OutletId);
        use.Parameters.AddWithValue("bill", bill);
        use.Parameters.AddWithValue("points", -points);
        use.Parameters.AddWithValue("discount", discountMinor);
        use.Parameters.AddWithValue("actor", scope.ActorId);
        await use.ExecuteNonQueryAsync(ct);
    }

    /// <summary>
    /// Points a bill earned, after any taken back. Before it is paid, the points it will earn if paid in full now. 0 when there are none.
    /// </summary>
    public static async Task<long> EarnedOnBillAsync(NpgsqlConnection c, NpgsqlTransaction tx, BillingScope scope, Guid bill, bool paid, CancellationToken ct)
    {
        if (!await ReadyAsync(c, tx, ct)) return 0;
        if (paid)
        {
            await using var cmd = new NpgsqlCommand(
                "SELECT COALESCE(sum(points),0)::bigint FROM public.customer_loyalty_entries WHERE bill_id=@bill AND kind IN ('earned','taken_back')", c, tx);
            cmd.Parameters.AddWithValue("bill", bill);
            return (long)(await cmd.ExecuteScalarAsync(ct))!;
        }
        if (await ReadRulesAsync(c, tx, scope.TenantId, ct) is not { Enabled: true } rules) return 0;
        return await BillCustomerAsync(c, tx, scope.TenantId, scope.OutletId, bill, false, ct) is null
            ? 0 : LoyaltyPoints.Earned(await ReadBillAsync(c, tx, bill, ct), rules.SpendPerPointMinor);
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
        if (await BillCustomerAsync(c, tx, scope.TenantId, scope.OutletId, bill, true, ct) is not { } customer) return;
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
    /// After an approved void, comp or refund, takes back the points the bill no longer deserves, at the rate it earned them, and
    /// gives back the points that were used on that part. Works also after the owner turns points off. The balance may go below zero when the points were already used.
    /// </summary>
    public static async Task CorrectAsync(NpgsqlTransaction tx, BillingScope scope, Guid bill, CancellationToken ct)
    {
        var c = tx.Connection!;
        if (!await ReadyAsync(c, tx, ct)) return;
        if (await BillCustomerAsync(c, tx, scope.TenantId, scope.OutletId, bill, true, ct) is not { } customer) return;
        await TakeBackAsync(tx, scope, bill, customer, ct);
        await ReturnAsync(tx, scope, bill, customer, ct);
    }

    private static async Task TakeBackAsync(NpgsqlTransaction tx, BillingScope scope, Guid bill, Guid customer, CancellationToken ct)
    {
        var c = tx.Connection!;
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
        if (excess > 0) await AdjustAsync(tx, scope, bill, customer, "taken_back", -excess, ct);
    }

    /// <summary>The used points sit on the bill they were issued with, so a split bill's parts are added up under it.</summary>
    private static async Task ReturnAsync(NpgsqlTransaction tx, BillingScope scope, Guid bill, Guid customer, CancellationToken ct)
    {
        var c = tx.Connection!;
        Guid root;
        long used, returned;
        await using (var read = new NpgsqlCommand("""
            SELECT e.bill_id, COALESCE(-sum(e.points) FILTER (WHERE e.kind='used'),0)::bigint, COALESCE(sum(e.points) FILTER (WHERE e.kind='returned'),0)::bigint
            FROM public.customer_loyalty_entries e
            WHERE e.kind IN ('used','returned') AND e.bill_id=(
              SELECT COALESCE((to_jsonb(b)->>'split_of_bill_id')::uuid,b.id) FROM public.restaurant_bills b WHERE b.id=@bill)
            GROUP BY e.bill_id
            """, c, tx))
        {
            read.Parameters.AddWithValue("bill", bill);
            await using var reader = await read.ExecuteReaderAsync(ct);
            if (!await reader.ReadAsync(ct)) return;
            (root, used, returned) = (reader.GetGuid(0), reader.GetInt64(1), reader.GetInt64(2));
        }
        var parts = new List<Guid>();
        await using (var active = new NpgsqlCommand("""
            SELECT b.id FROM public.restaurant_bills b CROSS JOIN LATERAL to_jsonb(b) j
            WHERE b.tenant_id=@tenant AND b.outlet_id=@outlet AND b.superseded_at IS NULL
              AND (b.id=@root OR (j->>'split_of_bill_id')::uuid=@root)
            """, c, tx))
        {
            active.Parameters.AddWithValue("tenant", scope.TenantId);
            active.Parameters.AddWithValue("outlet", scope.OutletId);
            active.Parameters.AddWithValue("root", root);
            await using var reader = await active.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct)) parts.Add(reader.GetGuid(0));
        }
        long corrected = 0, total = 0;
        foreach (var part in parts)
        {
            var money = await ReadBillAsync(c, tx, part, ct);
            // Voids are recorded on the lines, which leave out the round-off, so a full void can be 50 paise under the total.
            var full = Math.Max(money.TotalMinor - 50, 1);
            var share = Math.Max(money.VoidedMinor, money.RefundedMinor);
            corrected += share >= full ? money.TotalMinor : share;
            total += money.TotalMinor;
        }
        var owed = LoyaltyPoints.Returned(used, corrected, total) - returned;
        if (owed > 0) await AdjustAsync(tx, scope, root, customer, "returned", owed, ct);
    }

    private static async Task AdjustAsync(NpgsqlTransaction tx, BillingScope scope, Guid bill, Guid customer, string kind, long points, CancellationToken ct)
    {
        await using var add = new NpgsqlCommand("""
            INSERT INTO public.customer_loyalty_entries(tenant_id,customer_id,outlet_id,bill_id,kind,points,actor)
            VALUES(@tenant,@customer,@outlet,@bill,@kind,@points,@actor)
            """, tx.Connection!, tx);
        add.Parameters.AddWithValue("tenant", scope.TenantId);
        add.Parameters.AddWithValue("customer", customer);
        add.Parameters.AddWithValue("outlet", scope.OutletId);
        add.Parameters.AddWithValue("bill", bill);
        add.Parameters.AddWithValue("kind", kind);
        add.Parameters.AddWithValue("points", points);
        add.Parameters.AddWithValue("actor", scope.ActorId);
        await add.ExecuteNonQueryAsync(ct);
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

    /// <summary>The bill's customer, locked for a write. Null when the bill has none, was a Swiggy or Zomato order, or the customer was erased.</summary>
    private static async Task<Guid?> BillCustomerAsync(NpgsqlConnection c, NpgsqlTransaction tx, Guid tenant, Guid outlet, Guid bill, bool forWrite, CancellationToken ct)
    {
        await using var cmd = new NpgsqlCommand("""
            SELECT rc.id FROM public.restaurant_bills b
            JOIN public.restaurant_customers rc ON rc.id=b.customer_id AND rc.tenant_id=b.tenant_id
            LEFT JOIN public.restaurant_orders o ON o.id=b.order_id
            LEFT JOIN public.dining_sessions s ON s.id=COALESCE(b.session_id,o.session_id)
            WHERE b.id=@bill AND b.tenant_id=@tenant AND b.outlet_id=@outlet AND rc.erased_at IS NULL
              AND to_jsonb(s)->>'channel' IS NULL
            """ + (forWrite ? " FOR NO KEY UPDATE OF rc" : ""), c, tx);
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
