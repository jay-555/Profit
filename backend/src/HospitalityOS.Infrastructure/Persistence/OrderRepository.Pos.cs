using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed partial class OrderRepository
{
    public Task<OrderDataResult> OpenBillByPhoneAsync(Guid tenant, Guid outlet, Guid actor, string phone, CancellationToken ct)
    {
        if (DiningCustomerRules.NormalizePhone(phone) is not { } normalized)
            return Task.FromResult(new OrderDataResult(400, Error: "Enter a valid phone number."));
        return Data(tenant, outlet, actor, false, async (connection, transaction) =>
        {
            await LiveDiningRepository.Authorize(connection, transaction, tenant, outlet, actor, Permissions.GuestsRead, ct);
            await using var command = Scoped(connection, transaction, tenant, outlet, """
                SELECT s.id, o.id, upper(left(replace(CASE WHEN s.billing_mode='session' THEN s.id ELSE o.id END::text,'-',''),12)),
                       COALESCE(to_jsonb(s)->>'kind','dine-in'),
                       COALESCE(t.labels, CASE WHEN COALESCE(to_jsonb(s)->>'kind','dine-in')='takeaway'
                         THEN 'Takeaway '||COALESCE(to_jsonb(s)->>'pickup_token','') END),
                       g.display_name
                FROM public.dining_sessions s
                JOIN public.dining_session_customers link ON link.session_id=s.id AND link.tenant_id=s.tenant_id AND link.outlet_id=s.outlet_id
                JOIN public.restaurant_customers g ON g.id=link.customer_id AND g.tenant_id=s.tenant_id
                JOIN public.restaurant_orders o ON o.session_id=s.id AND o.tenant_id=s.tenant_id AND o.outlet_id=s.outlet_id AND o.status<>'cancelled'
                LEFT JOIN LATERAL (
                    SELECT string_agg(d.label,', ' ORDER BY d.label) AS labels
                    FROM public.dining_session_table_assignments a
                    JOIN public.dining_tables d ON d.id=a.table_id AND d.outlet_id=a.outlet_id
                    WHERE a.session_id=s.id AND a.tenant_id=@tenant AND a.outlet_id=@outlet AND a.released_at IS NULL
                ) t ON true
                WHERE s.tenant_id=@tenant AND s.outlet_id=@outlet AND s.closed_at IS NULL AND g.phone=@phone
                ORDER BY o.updated_at DESC, o.id DESC
                LIMIT 1
                """);
            command.Parameters.AddWithValue("phone", normalized);
            await using var reader = await command.ExecuteReaderAsync(ct);
            if (!await reader.ReadAsync(ct)) return new(200, new { match = (OpenBillMatch?)null });
            var kind = reader.GetString(3) is "takeaway" ? "takeaway" : "dine-in";
            return new(200, new
            {
                match = new OpenBillMatch(reader.GetGuid(0), reader.GetGuid(1), reader.GetString(2), kind,
                    reader.IsDBNull(4) ? null : reader.GetString(4),
                    reader.IsDBNull(5) ? null : reader.GetString(5))
            });
        }, ct);
    }

    public Task<OrderDataResult> VisitContextAsync(Guid tenant, Guid outlet, Guid actor, Guid session, CancellationToken ct)
    {
        if (session == Guid.Empty) return Task.FromResult(new OrderDataResult(400, Error: "A valid session is required."));
        return Data(tenant, outlet, actor, false, async (connection, transaction) =>
        {
            await using var command = Scoped(connection, transaction, tenant, outlet, """
                SELECT s.id, COALESCE(to_jsonb(s)->>'kind','dine-in'), to_jsonb(s)->>'pickup_token', s.guest_count
                FROM public.dining_sessions s
                WHERE s.id=@session AND s.tenant_id=@tenant AND s.outlet_id=@outlet AND s.closed_at IS NULL
                """);
            command.Parameters.AddWithValue("session", session);
            string kind;
            string? token;
            int guests;
            await using (var reader = await command.ExecuteReaderAsync(ct))
            {
                if (!await reader.ReadAsync(ct)) return new(404, Error: "Active session not found.");
                kind = reader.GetString(1) is "takeaway" ? "takeaway" : "dine-in";
                token = reader.IsDBNull(2) ? null : reader.GetString(2);
                guests = reader.GetInt32(3);
            }

            var tables = new List<VisitTable>();
            await using (var labels = Scoped(connection, transaction, tenant, outlet, """
                SELECT a.name, d.label, s.guest_count
                FROM public.dining_session_table_assignments x
                JOIN public.dining_tables d ON d.id=x.table_id AND d.outlet_id=x.outlet_id
                JOIN public.dining_areas a ON a.id=d.area_id AND a.outlet_id=d.outlet_id
                JOIN public.dining_sessions s ON s.id=x.session_id AND s.tenant_id=x.tenant_id AND s.outlet_id=x.outlet_id
                WHERE x.session_id=@session AND x.tenant_id=@tenant AND x.outlet_id=@outlet AND x.released_at IS NULL
                ORDER BY d.label
                """))
            {
                labels.Parameters.AddWithValue("session", session);
                await using var reader = await labels.ExecuteReaderAsync(ct);
                while (await reader.ReadAsync(ct))
                    tables.Add(new(reader.GetString(0), reader.GetString(1), reader.GetInt32(2)));
            }

            if (kind == "dine-in" && tables.Count == 0)
                return new(409, Error: "This dining session is no longer active in the selected outlet.");
            return new(200, new VisitContext(session, kind, token, guests, tables));
        }, ct);
    }

    public Task<OrderDataResult> OpenTakeawayAsync(Guid tenant, Guid outlet, Guid actor, TakeawayOpenRequest request, CancellationToken ct)
    {
        if (request.OperationId == Guid.Empty)
            return Task.FromResult(new OrderDataResult(400, Error: "A valid operation ID is required."));
        DiningCustomerInput? customer = null;
        if (request.Customer is not null)
        {
            customer = DiningCustomerRules.Normalize(request.Customer);
            if (customer is null) return Task.FromResult(new OrderDataResult(400, Error: "Enter a valid customer phone number and optional name."));
        }

        return Data(tenant, outlet, actor, true, async (connection, transaction) =>
        {
            await LiveDiningRepository.Authorize(connection, transaction, tenant, outlet, actor, Permissions.OrdersCreate, ct);
            await LiveDiningRepository.Authorize(connection, transaction, tenant, outlet, actor, Permissions.MenuRead, ct);
            await LiveDiningRepository.Authorize(connection, transaction, tenant, outlet, actor, Permissions.TablesRead, ct);
            if (customer is not null)
                await LiveDiningRepository.Authorize(connection, transaction, tenant, outlet, actor, Permissions.GuestsManage, ct);

            await using (var replay = Scoped(connection, transaction, tenant, outlet, """
                SELECT session_id, pickup_token FROM public.takeaway_opening_operations
                WHERE tenant_id=@tenant AND outlet_id=@outlet AND actor_id=@actor AND operation_id=@operation
                """))
            {
                replay.Parameters.AddWithValue("actor", actor);
                replay.Parameters.AddWithValue("operation", request.OperationId);
                await using var reader = await replay.ExecuteReaderAsync(ct);
                if (await reader.ReadAsync(ct))
                    return new(200, new TakeawayOpenReceipt(request.OperationId, reader.GetGuid(0), reader.GetString(1)), Replayed: true);
            }

            var token = await NextPickupTokenAsync(connection, transaction, tenant, outlet, ct);
            Guid session;
            await using (var insert = Scoped(connection, transaction, tenant, outlet, """
                INSERT INTO public.dining_sessions(tenant_id,outlet_id,table_id,guest_count,opened_by,kind,pickup_token)
                VALUES(@tenant,@outlet,NULL,1,@actor,'takeaway',@token)
                RETURNING id
                """))
            {
                insert.Parameters.AddWithValue("actor", actor);
                insert.Parameters.AddWithValue("token", token);
                session = (Guid)(await insert.ExecuteScalarAsync(ct))!;
            }

            if (customer is not null && !await LinkTakeawayCustomerAsync(connection, transaction, tenant, outlet, actor, session, customer, ct))
                return new(409, Error: "Customer link conflict.");

            await using (var record = Scoped(connection, transaction, tenant, outlet, """
                INSERT INTO public.takeaway_opening_operations(operation_id,tenant_id,outlet_id,actor_id,session_id,pickup_token)
                VALUES(@operation,@tenant,@outlet,@actor,@session,@token)
                """))
            {
                record.Parameters.AddWithValue("operation", request.OperationId);
                record.Parameters.AddWithValue("actor", actor);
                record.Parameters.AddWithValue("session", session);
                record.Parameters.AddWithValue("token", token);
                await record.ExecuteNonQueryAsync(ct);
            }

            return new(200, new TakeawayOpenReceipt(request.OperationId, session, token));
        }, ct);
    }

    public Task<OrderDataResult> MergeTakeawayAsync(Guid tenant, Guid outlet, Guid actor, TakeawayMergeRequest request, CancellationToken ct)
    {
        if (request.SourceSessionId == Guid.Empty || request.TargetSessionId == Guid.Empty || request.SourceSessionId == request.TargetSessionId)
            return Task.FromResult(new OrderDataResult(400, Error: "Choose two different takeaway bills."));
        return Data(tenant, outlet, actor, true, async (connection, transaction) =>
        {
            await LiveDiningRepository.Authorize(connection, transaction, tenant, outlet, actor, Permissions.OrdersUpdate, ct);
            await LiveDiningRepository.Authorize(connection, transaction, tenant, outlet, actor, Permissions.TablesManage, ct);

            async Task<bool> OpenTakeaway(Guid session)
            {
                await using var command = Scoped(connection, transaction, tenant, outlet, """
                    SELECT 1 FROM public.dining_sessions
                    WHERE id=@session AND tenant_id=@tenant AND outlet_id=@outlet AND closed_at IS NULL
                      AND COALESCE(to_jsonb(dining_sessions)->>'kind','dine-in')='takeaway'
                    FOR UPDATE
                    """);
                command.Parameters.AddWithValue("session", session);
                return await command.ExecuteScalarAsync(ct) is not null;
            }

            if (!await OpenTakeaway(request.SourceSessionId) || !await OpenTakeaway(request.TargetSessionId))
                return new(409, Error: "Both bills must be open takeaway sales.");

            await using (var billed = Scoped(connection, transaction, tenant, outlet, """
                SELECT 1 FROM public.restaurant_bills
                WHERE tenant_id=@tenant AND outlet_id=@outlet
                  AND session_id IN (@source,@target) AND status IN ('issued','partially_paid','paid')
                LIMIT 1
                """))
            {
                billed.Parameters.AddWithValue("source", request.SourceSessionId);
                billed.Parameters.AddWithValue("target", request.TargetSessionId);
                if (await billed.ExecuteScalarAsync(ct) is not null)
                    return new(409, Error: "Issued bills cannot be merged.");
            }

            await using (var move = Scoped(connection, transaction, tenant, outlet, """
                UPDATE public.restaurant_orders
                SET session_id=@target, updated_at=now()
                WHERE tenant_id=@tenant AND outlet_id=@outlet AND session_id=@source AND status<>'cancelled'
                """))
            {
                move.Parameters.AddWithValue("source", request.SourceSessionId);
                move.Parameters.AddWithValue("target", request.TargetSessionId);
                await move.ExecuteNonQueryAsync(ct);
            }

            await using (var close = Scoped(connection, transaction, tenant, outlet, """
                UPDATE public.dining_sessions
                SET closed_at=now(), closed_by=@actor
                WHERE id=@source AND tenant_id=@tenant AND outlet_id=@outlet AND closed_at IS NULL
                """))
            {
                close.Parameters.AddWithValue("source", request.SourceSessionId);
                close.Parameters.AddWithValue("actor", actor);
                if (await close.ExecuteNonQueryAsync(ct) != 1)
                    return new(409, Error: "The source takeaway bill changed. Refresh and retry.");
            }

            return new(200, new { sourceSessionId = request.SourceSessionId, targetSessionId = request.TargetSessionId });
        }, ct);
    }

    public Task<OrderDataResult> ResolveCouponAsync(Guid tenant, Guid outlet, Guid actor, string code, CancellationToken ct)
    {
        var normalized = code?.Trim().ToUpperInvariant() ?? "";
        if (normalized.Length is < 2 or > 32 || normalized.Any(c => !char.IsAsciiLetterOrDigit(c)))
            return Task.FromResult(new OrderDataResult(400, Error: "Enter a valid coupon code."));
        return Data(tenant, outlet, actor, false, async (connection, transaction) =>
        {
            await LiveDiningRepository.Authorize(connection, transaction, tenant, outlet, actor, Permissions.BillingCheckout, ct);
            await using var command = Scoped(connection, transaction, tenant, outlet, """
                SELECT code, kind, value, min_subtotal_minor
                FROM public.restaurant_coupons
                WHERE tenant_id=@tenant AND outlet_id=@outlet AND active AND upper(code)=@code
                """);
            command.Parameters.AddWithValue("code", normalized);
            await using var reader = await command.ExecuteReaderAsync(ct);
            if (!await reader.ReadAsync(ct)) return new(404, Error: "Coupon code was not found for this outlet.");
            return new(200, new CouponOffer(reader.GetString(0), reader.GetString(1), reader.GetInt64(2), reader.GetInt64(3)));
        }, ct);
    }

    private static async Task SetOrderTypeAsync(Func<string, NpgsqlCommand> sql, Guid session, CancellationToken ct)
    {
        await using (var probe = sql("""
            SELECT EXISTS(
                SELECT 1 FROM information_schema.columns
                WHERE table_schema='public' AND table_name='restaurant_orders' AND column_name='order_type')
            """))
        {
            if (!probe.Parameters.Contains("session"))
                probe.Parameters.AddWithValue("session", session);
            if (await probe.ExecuteScalarAsync(ct) is not true) return;
        }

        await ExecuteSavepointAsync(sql, "SAVEPOINT set_order_type", session, ct);
        try
        {
            await using var command = sql("""
                UPDATE public.restaurant_orders o
                SET order_type=COALESCE(to_jsonb(s)->>'kind','dine-in')
                FROM public.dining_sessions s
                WHERE o.session_id=s.id AND o.tenant_id=s.tenant_id AND o.outlet_id=s.outlet_id
                  AND o.session_id=@session AND o.tenant_id=@tenant AND o.outlet_id=@outlet
                """);
            if (!command.Parameters.Contains("session"))
                command.Parameters.AddWithValue("session", session);
            await command.ExecuteNonQueryAsync(ct);
            await ExecuteSavepointAsync(sql, "RELEASE SAVEPOINT set_order_type", session, ct);
        }
        catch (PostgresException e) when (e.SqlState is PostgresErrorCodes.UndefinedColumn or PostgresErrorCodes.UndefinedTable)
        {
            await ExecuteSavepointAsync(sql, "ROLLBACK TO SAVEPOINT set_order_type", session, ct);
        }
    }

    private static async Task ExecuteSavepointAsync(Func<string, NpgsqlCommand> sql, string statement, Guid session, CancellationToken ct)
    {
        await using var command = sql(statement);
        if (!command.Parameters.Contains("session"))
            command.Parameters.AddWithValue("session", session);
        await command.ExecuteNonQueryAsync(ct);
    }

    private static async Task<string> NextPickupTokenAsync(NpgsqlConnection connection, NpgsqlTransaction transaction,
        Guid tenant, Guid outlet, CancellationToken ct)
    {
        await using var command = new NpgsqlCommand("""
            SELECT COALESCE(MAX(NULLIF(regexp_replace(pickup_token, '[^0-9]', '', 'g'), '')::int), 0) + 1
            FROM public.dining_sessions
            WHERE tenant_id=@tenant AND outlet_id=@outlet AND kind='takeaway'
              AND opened_at >= date_trunc('day', now())
            """, connection, transaction);
        command.Parameters.AddWithValue("tenant", tenant);
        command.Parameters.AddWithValue("outlet", outlet);
        var next = Convert.ToInt32(await command.ExecuteScalarAsync(ct));
        return "P" + next.ToString("000");
    }

    private static async Task<bool> LinkTakeawayCustomerAsync(NpgsqlConnection connection, NpgsqlTransaction transaction,
        Guid tenant, Guid outlet, Guid actor, Guid session, DiningCustomerInput customer, CancellationToken ct)
    {
        await using var command = new NpgsqlCommand("""
            WITH customer AS (
                INSERT INTO public.restaurant_customers(tenant_id, phone, display_name)
                VALUES (@tenant, @phone, @name)
                ON CONFLICT (tenant_id, phone) DO UPDATE SET phone = EXCLUDED.phone
                RETURNING id
            )
            INSERT INTO public.dining_session_customers(session_id, outlet_id, tenant_id, customer_id, linked_by)
            SELECT @session, @outlet, @tenant, id, @actor FROM customer
            ON CONFLICT (session_id) DO UPDATE SET customer_id = EXCLUDED.customer_id
            WHERE dining_session_customers.customer_id = EXCLUDED.customer_id
            """, connection, transaction);
        command.Parameters.AddWithValue("tenant", tenant);
        command.Parameters.AddWithValue("outlet", outlet);
        command.Parameters.AddWithValue("actor", actor);
        command.Parameters.AddWithValue("session", session);
        command.Parameters.AddWithValue("phone", customer.Phone!);
        command.Parameters.AddWithValue("name", NpgsqlTypes.NpgsqlDbType.Text, (object?)customer.Name ?? DBNull.Value);
        return await command.ExecuteNonQueryAsync(ct) == 1;
    }
}
