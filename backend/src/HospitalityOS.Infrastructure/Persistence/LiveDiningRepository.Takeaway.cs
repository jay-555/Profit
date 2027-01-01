using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using Npgsql;
namespace HospitalityOS.Infrastructure.Persistence;

/// <summary>
/// Takeaway orders: a dining session without a table, numbered by a token that restarts every
/// service day (IST) per outlet. Orders, kitchen tickets and bills hang off the session as usual.
/// </summary>
public sealed partial class LiveDiningRepository
{
    public const int MaxTakeawayToken = 9999;
    // Service day for tokens follows the restaurant's reporting day.
    private const string ServiceDay = "(now() AT TIME ZONE 'Asia/Kolkata')::date";
    private const string TakeawayColumns = """
        s.id,s.token_number,s.service_date,s.opened_at,rc.display_name
        FROM public.dining_sessions s
        LEFT JOIN public.dining_session_customers sc ON sc.session_id=s.id AND sc.tenant_id=s.tenant_id AND sc.outlet_id=s.outlet_id
        LEFT JOIN public.restaurant_customers rc ON rc.id=sc.customer_id AND rc.tenant_id=s.tenant_id
        """ + "\n";

    private static TakeawayDto ReadTakeaway(NpgsqlDataReader rd) =>
        new(rd.GetGuid(0), rd.GetInt32(1), rd.GetFieldValue<DateOnly>(2),
            rd.GetFieldValue<DateTimeOffset>(3), rd.IsDBNull(4) ? null : rd.GetString(4));

    private static bool TakeawaySchemaMissing(PostgresException e) =>
        e.SqlState is PostgresErrorCodes.UndefinedTable or PostgresErrorCodes.UndefinedColumn;

    public async Task<TakeawayResult> OpenTakeawayAsync(Guid tenant, Guid outlet, Guid actor, Guid operationId, DiningCustomerInput? customer, CancellationToken ct)
    {
        if (operationId == Guid.Empty) return new(400, "An operation ID is required.");
        if (customer is not null)
        {
            if (DiningCustomerRules.Normalize(customer) is not { } normalized) return new(400, "Enter a valid customer phone number and optional name.");
            customer = normalized;
        }
        try
        {
            await using var c = Connection(); await c.OpenAsync(ct); await using var tx = await c.BeginTransactionAsync(ct);
            await Authorize(c, tx, tenant, outlet, actor, Permissions.TablesManage, ct);
            if (customer is not null) await Authorize(c, tx, tenant, outlet, actor, Permissions.GuestsManage, ct);
            await LockOutlet(c, tx, tenant, outlet, actor, ct);
            NpgsqlCommand Sql(string sql)
            {
                var cmd = Command(c, tx, sql, tenant, outlet, actor);
                cmd.Parameters.AddWithValue("operation", operationId);
                return cmd;
            }

            // A retried request returns the session it already opened, even if it has closed since.
            await using (var replay = Sql("SELECT " + TakeawayColumns + """
                WHERE s.tenant_id=@tenant AND s.outlet_id=@outlet AND s.opened_by=@actor
                  AND s.service_mode='takeaway' AND s.opening_operation_id=@operation
                """))
            await using (var rd = await replay.ExecuteReaderAsync(ct))
                if (await rd.ReadAsync(ct)) { var existing = ReadTakeaway(rd); await rd.CloseAsync(); await tx.CommitAsync(ct); return new(200, Takeaway: existing, Replayed: true); }

            int token;
            await using (var next = Sql($"""
                SELECT COALESCE(MAX(token_number),0)+1 FROM public.dining_sessions
                WHERE tenant_id=@tenant AND outlet_id=@outlet AND service_mode='takeaway' AND service_date={ServiceDay}
                """))
                token = Convert.ToInt32(await next.ExecuteScalarAsync(ct));
            if (token > MaxTakeawayToken) return new(409, "All takeaway tokens for today are used.");

            Guid session;
            var consolidated = TableBillOpening(tenant, outlet);
            await using (var insert = Sql(consolidated
                ? $"""
                INSERT INTO public.dining_sessions(tenant_id,outlet_id,table_id,guest_count,opened_by,service_mode,token_number,service_date,opening_operation_id,billing_mode)
                VALUES(@tenant,@outlet,NULL,1,@actor,'takeaway',@token,{ServiceDay},@operation,'session') RETURNING id
                """
                : $"""
                INSERT INTO public.dining_sessions(tenant_id,outlet_id,table_id,guest_count,opened_by,service_mode,token_number,service_date,opening_operation_id)
                VALUES(@tenant,@outlet,NULL,1,@actor,'takeaway',@token,{ServiceDay},@operation) RETURNING id
                """))
            {
                insert.Parameters.AddWithValue("token", token);
                session = (Guid)(await insert.ExecuteScalarAsync(ct))!;
            }
            if (customer is not null && !await LinkCustomerAsync(c, tx, tenant, outlet, actor, session, customer, ct))
                return new(409, "Customer link conflict.");

            TakeawayDto opened;
            await using (var read = Sql("SELECT " + TakeawayColumns + " WHERE s.id=@session"))
            {
                read.Parameters.AddWithValue("session", session);
                await using var rd = await read.ExecuteReaderAsync(ct);
                await rd.ReadAsync(ct);
                opened = ReadTakeaway(rd);
            }
            await tx.CommitAsync(ct);
            return new(200, Takeaway: opened);
        }
        catch (PostgresException e) when (TakeawaySchemaMissing(e)) { throw new LiveDiningUnavailableException(); }
        catch (PostgresException e) when (e.SqlState is PostgresErrorCodes.UniqueViolation or PostgresErrorCodes.DeadlockDetected or PostgresErrorCodes.SerializationFailure)
        { return new(409, "Concurrent takeaway conflict. Retry the same request."); }
    }

    public async Task<IReadOnlyList<TakeawayDto>> ReadTakeawaysAsync(Guid tenant, Guid outlet, Guid actor, CancellationToken ct)
    {
        try
        {
            await using var c = Connection(); await c.OpenAsync(ct); await using var tx = await c.BeginTransactionAsync(ct);
            await Authorize(c, tx, tenant, outlet, actor, Permissions.TablesRead, ct);
            await using var cmd = Command(c, tx, "SELECT " + TakeawayColumns + """
                WHERE s.tenant_id=@tenant AND s.outlet_id=@outlet AND s.service_mode='takeaway' AND s.closed_at IS NULL
                ORDER BY s.opened_at, s.token_number
                LIMIT 200
                """, tenant, outlet, actor);
            var rows = new List<TakeawayDto>();
            await using (var rd = await cmd.ExecuteReaderAsync(ct)) while (await rd.ReadAsync(ct)) rows.Add(ReadTakeaway(rd));
            await tx.CommitAsync(ct);
            return rows;
        }
        catch (PostgresException e) when (TakeawaySchemaMissing(e)) { throw new LiveDiningUnavailableException(); }
    }

    public async Task<TakeawayResult> CloseTakeawayAsync(Guid tenant, Guid outlet, Guid actor, Guid session, CancellationToken ct)
    {
        if (session == Guid.Empty) return new(400, "A takeaway visit is required.");
        try
        {
            await using var c = Connection(); await c.OpenAsync(ct); await using var tx = await c.BeginTransactionAsync(ct);
            await Authorize(c, tx, tenant, outlet, actor, Permissions.TablesManage, ct);
            await LockOutlet(c, tx, tenant, outlet, actor, ct);
            NpgsqlCommand Sql(string sql)
            {
                var cmd = Command(c, tx, sql, tenant, outlet, actor);
                cmd.Parameters.AddWithValue("session", session);
                return cmd;
            }
            await using (var find = Sql("SELECT closed_at IS NULL FROM public.dining_sessions WHERE id=@session AND tenant_id=@tenant AND outlet_id=@outlet AND service_mode='takeaway' FOR UPDATE"))
            {
                var open = await find.ExecuteScalarAsync(ct);
                if (open is null) return new(404, "Takeaway order not found.");
                if (open is false) { await tx.CommitAsync(ct); return new(204, Replayed: true); }
            }
            // Same rule as closing a table: draft and confirmed orders must be finished or cancelled first.
            await using (var busy = Sql("""
                SELECT COUNT(*) FILTER (WHERE status IS DISTINCT FROM 'completed' AND status IS DISTINCT FROM 'cancelled')::int
                FROM public.restaurant_orders WHERE session_id=@session AND tenant_id=@tenant AND outlet_id=@outlet
                """))
                if (Convert.ToInt32(await busy.ExecuteScalarAsync(ct)) > 0) return new(409, "Finish or cancel the open orders before closing this takeaway.");
            await using (var close = Sql("UPDATE public.dining_sessions SET closed_at=now(),closed_by=@actor WHERE id=@session AND tenant_id=@tenant AND outlet_id=@outlet AND closed_at IS NULL"))
                if (await close.ExecuteNonQueryAsync(ct) != 1) return new(409, "Takeaway changed. Refresh and retry.");
            await tx.CommitAsync(ct);
            return new(204);
        }
        catch (PostgresException e) when (TakeawaySchemaMissing(e)) { throw new LiveDiningUnavailableException(); }
        catch (PostgresException e) when (e.SqlState is PostgresErrorCodes.CheckViolation) { return new(409, "Settle the bill and mark the food served before closing this takeaway."); }
        catch (PostgresException e) when (e.SqlState is PostgresErrorCodes.DeadlockDetected or PostgresErrorCodes.SerializationFailure) { return new(409, "Concurrent takeaway conflict."); }
    }
}
