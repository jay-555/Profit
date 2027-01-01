using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

/// <summary>
/// Delivery orders: a dining session without a table, numbered each service day, with a customer and address.
/// Orders, kitchen tickets and bills hang off the session the same way takeaway does.
/// </summary>
public sealed partial class LiveDiningRepository
{
    private const string DeliveryColumns = """
        s.id,s.token_number,s.service_date,s.opened_at,rc.display_name,rc.phone,s.delivery_address
        FROM public.dining_sessions s
        LEFT JOIN public.dining_session_customers sc ON sc.session_id=s.id AND sc.tenant_id=s.tenant_id AND sc.outlet_id=s.outlet_id
        LEFT JOIN public.restaurant_customers rc ON rc.id=sc.customer_id AND rc.tenant_id=s.tenant_id
        """ + "\n";

    private static DeliveryDto ReadDelivery(NpgsqlDataReader rd) =>
        new(rd.GetGuid(0), rd.GetInt32(1), rd.GetFieldValue<DateOnly>(2),
            rd.GetFieldValue<DateTimeOffset>(3),
            rd.IsDBNull(4) ? null : rd.GetString(4),
            rd.IsDBNull(5) ? null : rd.GetString(5),
            rd.IsDBNull(6) ? null : rd.GetString(6));

    public static string? NormalizeDeliveryAddress(string? address)
    {
        var value = address?.Replace('\n', ' ').Replace('\r', ' ').Trim();
        if (string.IsNullOrEmpty(value) || value.Length is < 5 or > 300 || value.Any(char.IsControl)) return null;
        return value;
    }

    public Task<DeliveryResult> OpenDeliveryAsync(Guid tenant, Guid outlet, Guid actor, Guid operationId,
        DiningCustomerInput? customer, string? address, CancellationToken ct)
        => OpenDeliveryCoreAsync(tenant, outlet, actor, operationId, customer, address, Permissions.TablesManage, ct);

    public Task<DeliveryResult> OpenChannelDeliveryAsync(Guid tenant, Guid outlet, Guid actor, Guid operationId,
        DiningCustomerInput? customer, string? address, CancellationToken ct)
        => OpenDeliveryCoreAsync(tenant, outlet, actor, operationId, customer, address, Permissions.OrdersCreate, ct);

    private async Task<DeliveryResult> OpenDeliveryCoreAsync(Guid tenant, Guid outlet, Guid actor, Guid operationId,
        DiningCustomerInput? customer, string? address, string openPermission, CancellationToken ct)
    {
        if (operationId == Guid.Empty) return new(400, "An operation ID is required.");
        if (customer is null || DiningCustomerRules.Normalize(customer) is not { } normalized)
            return new(400, "Enter a valid customer phone number and name.");
        if (string.IsNullOrWhiteSpace(normalized.Name)) return new(400, "Enter the customer's name.");
        if (NormalizeDeliveryAddress(address) is not { } place)
            return new(400, "Enter a delivery address of 5 to 300 characters.");
        customer = normalized;
        try
        {
            await using var c = Connection(); await c.OpenAsync(ct); await using var tx = await c.BeginTransactionAsync(ct);
            await Authorize(c, tx, tenant, outlet, actor, openPermission, ct);
            if (openPermission == Permissions.OrdersCreate)
                await Authorize(c, tx, tenant, outlet, actor, Permissions.KotCreate, ct);
            await Authorize(c, tx, tenant, outlet, actor, Permissions.GuestsManage, ct);
            await LockOutlet(c, tx, tenant, outlet, actor, ct);
            NpgsqlCommand Sql(string sql)
            {
                var cmd = Command(c, tx, sql, tenant, outlet, actor);
                cmd.Parameters.AddWithValue("operation", operationId);
                return cmd;
            }

            await using (var replay = Sql("SELECT " + DeliveryColumns + """
                WHERE s.tenant_id=@tenant AND s.outlet_id=@outlet AND s.opened_by=@actor
                  AND s.service_mode='delivery' AND s.opening_operation_id=@operation
                """))
            await using (var rd = await replay.ExecuteReaderAsync(ct))
                if (await rd.ReadAsync(ct)) { var existing = ReadDelivery(rd); await rd.CloseAsync(); await tx.CommitAsync(ct); return new(200, Delivery: existing, Replayed: true); }

            int token;
            await using (var next = Sql($"""
                SELECT COALESCE(MAX(token_number),0)+1 FROM public.dining_sessions
                WHERE tenant_id=@tenant AND outlet_id=@outlet AND service_mode='delivery' AND service_date={ServiceDay}
                """))
                token = Convert.ToInt32(await next.ExecuteScalarAsync(ct));
            if (token > MaxTakeawayToken) return new(409, "All delivery order numbers for today are used.");

            Guid session;
            var consolidated = TableBillOpening(tenant, outlet);
            await using (var insert = Sql(consolidated
                ? $"""
                INSERT INTO public.dining_sessions(tenant_id,outlet_id,table_id,guest_count,opened_by,service_mode,token_number,service_date,opening_operation_id,billing_mode,delivery_address)
                VALUES(@tenant,@outlet,NULL,1,@actor,'delivery',@token,{ServiceDay},@operation,'session',@address) RETURNING id
                """
                : $"""
                INSERT INTO public.dining_sessions(tenant_id,outlet_id,table_id,guest_count,opened_by,service_mode,token_number,service_date,opening_operation_id,delivery_address)
                VALUES(@tenant,@outlet,NULL,1,@actor,'delivery',@token,{ServiceDay},@operation,@address) RETURNING id
                """))
            {
                insert.Parameters.AddWithValue("token", token);
                insert.Parameters.AddWithValue("address", place);
                session = (Guid)(await insert.ExecuteScalarAsync(ct))!;
            }
            if (!await LinkCustomerAsync(c, tx, tenant, outlet, actor, session, customer, ct))
                return new(409, "Customer link conflict.");

            DeliveryDto opened;
            await using (var read = Sql("SELECT " + DeliveryColumns + " WHERE s.id=@session"))
            {
                read.Parameters.AddWithValue("session", session);
                await using var rd = await read.ExecuteReaderAsync(ct);
                await rd.ReadAsync(ct);
                opened = ReadDelivery(rd);
            }
            await tx.CommitAsync(ct);
            return new(200, Delivery: opened);
        }
        catch (PostgresException e) when (TakeawaySchemaMissing(e)) { throw new LiveDiningUnavailableException(); }
        catch (PostgresException e) when (e.SqlState is PostgresErrorCodes.UniqueViolation or PostgresErrorCodes.DeadlockDetected or PostgresErrorCodes.SerializationFailure)
        { return new(409, "Concurrent delivery conflict. Retry the same request."); }
    }

    public async Task<IReadOnlyList<DeliveryDto>> ReadDeliveriesAsync(Guid tenant, Guid outlet, Guid actor, CancellationToken ct)
    {
        try
        {
            await using var c = Connection(); await c.OpenAsync(ct); await using var tx = await c.BeginTransactionAsync(ct);
            await Authorize(c, tx, tenant, outlet, actor, Permissions.TablesRead, ct);
            await using var cmd = Command(c, tx, "SELECT " + DeliveryColumns + """
                WHERE s.tenant_id=@tenant AND s.outlet_id=@outlet AND s.service_mode='delivery' AND s.closed_at IS NULL
                ORDER BY s.opened_at, s.token_number
                LIMIT 200
                """, tenant, outlet, actor);
            var rows = new List<DeliveryDto>();
            await using (var rd = await cmd.ExecuteReaderAsync(ct)) while (await rd.ReadAsync(ct)) rows.Add(ReadDelivery(rd));
            await tx.CommitAsync(ct);
            return rows;
        }
        catch (PostgresException e) when (TakeawaySchemaMissing(e)) { throw new LiveDiningUnavailableException(); }
    }

    public async Task<DeliveryResult> CloseDeliveryAsync(Guid tenant, Guid outlet, Guid actor, Guid session, CancellationToken ct)
    {
        if (session == Guid.Empty) return new(400, "A delivery visit is required.");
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
            await using (var find = Sql("SELECT closed_at IS NULL FROM public.dining_sessions WHERE id=@session AND tenant_id=@tenant AND outlet_id=@outlet AND service_mode='delivery' FOR UPDATE"))
            {
                var open = await find.ExecuteScalarAsync(ct);
                if (open is null) return new(404, "Delivery order not found.");
                if (open is false) { await tx.CommitAsync(ct); return new(204, Replayed: true); }
            }
            await using (var busy = Sql("""
                SELECT COUNT(*) FILTER (WHERE status IS DISTINCT FROM 'completed' AND status IS DISTINCT FROM 'cancelled')::int
                FROM public.restaurant_orders WHERE session_id=@session AND tenant_id=@tenant AND outlet_id=@outlet
                """))
                if (Convert.ToInt32(await busy.ExecuteScalarAsync(ct)) > 0) return new(409, "Finish or cancel the open orders before closing this delivery.");
            await using (var close = Sql("UPDATE public.dining_sessions SET closed_at=now(),closed_by=@actor WHERE id=@session AND tenant_id=@tenant AND outlet_id=@outlet AND closed_at IS NULL"))
                if (await close.ExecuteNonQueryAsync(ct) != 1) return new(409, "Delivery changed. Refresh and retry.");
            await tx.CommitAsync(ct);
            return new(204);
        }
        catch (PostgresException e) when (TakeawaySchemaMissing(e)) { throw new LiveDiningUnavailableException(); }
        catch (PostgresException e) when (e.SqlState is PostgresErrorCodes.CheckViolation) { return new(409, "Settle the bill and mark the food served before closing this delivery."); }
        catch (PostgresException e) when (e.SqlState is PostgresErrorCodes.DeadlockDetected or PostgresErrorCodes.SerializationFailure) { return new(409, "Concurrent delivery conflict."); }
    }

    public async Task<DeliveryResult> SaveDeliveryAddressAsync(Guid tenant, Guid outlet, Guid actor, Guid session, string? address, CancellationToken ct)
    {
        if (session == Guid.Empty) return new(400, "A delivery visit is required.");
        if (NormalizeDeliveryAddress(address) is not { } place)
            return new(400, "Enter a delivery address of 5 to 300 characters.");
        try
        {
            await using var c = Connection(); await c.OpenAsync(ct); await using var tx = await c.BeginTransactionAsync(ct);
            await Authorize(c, tx, tenant, outlet, actor, Permissions.TablesManage, ct);
            await LockOutlet(c, tx, tenant, outlet, actor, ct);
            await using (var billed = Command(c, tx, """
                SELECT EXISTS(SELECT 1 FROM public.restaurant_bills WHERE session_id=@session AND tenant_id=@tenant AND outlet_id=@outlet AND superseded_at IS NULL)
                """, tenant, outlet, actor))
            {
                billed.Parameters.AddWithValue("session", session);
                if (await billed.ExecuteScalarAsync(ct) is true) return new(409, "The bill is issued, so the address can no longer change.");
            }
            await using (var update = Command(c, tx, """
                UPDATE public.dining_sessions SET delivery_address=@address
                WHERE id=@session AND tenant_id=@tenant AND outlet_id=@outlet AND service_mode='delivery' AND closed_at IS NULL
                """, tenant, outlet, actor))
            {
                update.Parameters.AddWithValue("session", session);
                update.Parameters.AddWithValue("address", place);
                if (await update.ExecuteNonQueryAsync(ct) != 1) return new(404, "Delivery order not found.");
            }
            DeliveryDto saved;
            await using (var read = Command(c, tx, "SELECT " + DeliveryColumns + " WHERE s.id=@session", tenant, outlet, actor))
            {
                read.Parameters.AddWithValue("session", session);
                await using var rd = await read.ExecuteReaderAsync(ct);
                if (!await rd.ReadAsync(ct)) return new(404, "Delivery order not found.");
                saved = ReadDelivery(rd);
            }
            await tx.CommitAsync(ct);
            return new(200, Delivery: saved);
        }
        catch (PostgresException e) when (TakeawaySchemaMissing(e)) { throw new LiveDiningUnavailableException(); }
    }
}
