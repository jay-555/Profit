using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using Microsoft.Extensions.Configuration;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed partial class OrderRepository
{
    private bool UnifiedDispatchEnabled => configuration.GetValue<bool>("Orders:UnifiedDispatchEnabled") &&
        configuration.GetValue<bool>("Kot:Enabled");

    public Task<OrderDataResult> SendRoundAsync(Guid tenant, Guid outlet, Guid actor, Guid order, SendOrderRound request, CancellationToken ct)
    {
        if (order == Guid.Empty || request.OperationId == Guid.Empty || request.Version is not long version ||
            version < 0 || version == long.MaxValue || request.ExpectedSubtotal is not decimal subtotal ||
            subtotal < 0 || decimal.Round(subtotal, 2) != subtotal)
            return Task.FromResult(new OrderDataResult(400, Error: "Order, operation, version and reviewed subtotal are required."));

        return Data(tenant, outlet, actor, true, async (connection, transaction) =>
        {
            await LiveDiningRepository.Authorize(connection, transaction, tenant, outlet, actor, Permissions.OrdersRead, ct);
            await LiveDiningRepository.Authorize(connection, transaction, tenant, outlet, actor, Permissions.KotCreate, ct);

            NpgsqlCommand Sql(string sql)
            {
                var command = Scoped(connection, transaction, tenant, outlet, sql);
                command.Parameters.AddWithValue("order", order);
                command.Parameters.AddWithValue("actor", actor);
                command.Parameters.AddWithValue("operation", request.OperationId);
                return command;
            }

            await using (var replay = Sql("""
                SELECT order_id,draft_version,expected_subtotal,customer_acknowledged,ticket_ids
                FROM public.restaurant_order_round_dispatch_receipts
                WHERE tenant_id=@tenant AND outlet_id=@outlet AND actor_id=@actor AND operation_id=@operation
                """))
            await using (var reader = await replay.ExecuteReaderAsync(ct))
            {
                if (await reader.ReadAsync(ct))
                {
                    if (reader.GetGuid(0) != order || reader.GetInt64(1) != version ||
                        reader.GetDecimal(2) != subtotal || reader.GetBoolean(3) != request.CustomerAcknowledged)
                        return new(409, Error: "Kitchen send payload changed.", ConflictCode: "round_send_payload_changed");
                    return new(200, new OrderRoundReceipt(order, version + 1, reader.GetFieldValue<Guid[]>(4)), Replayed: true);
                }
            }

            await using (var active = Sql("""
                SELECT EXISTS (
                    SELECT FROM public.restaurant_bills b
                    WHERE b.session_id=s.id AND b.tenant_id=s.tenant_id AND b.outlet_id=s.outlet_id AND b.superseded_at IS NULL
                ) FROM public.restaurant_orders o
                JOIN public.dining_sessions s ON s.id=o.session_id AND s.tenant_id=o.tenant_id AND s.outlet_id=o.outlet_id
                WHERE o.id=@order AND o.tenant_id=@tenant AND o.outlet_id=@outlet
                  AND s.closed_at IS NULL AND to_jsonb(s)->>'billing_mode'='session'
                FOR UPDATE OF s
                """))
            {
                var billed = await active.ExecuteScalarAsync(ct);
                if (billed is null)
                    return new(409, Error: "An active consolidated visit is required.", ConflictCode: "visit_unavailable");
                if (billed is true)
                    return new(409, Error: "This visit already has an invoice.", ConflictCode: "session_billed");
            }

            var confirmation = await ConfirmInTransactionAsync(connection, transaction, tenant, outlet, actor, order,
                version, ct, subtotal, request.CustomerAcknowledged);
            if (confirmation.StatusCode != 200) return confirmation;

            var dispatch = await KotRepository.DispatchInTransactionAsync(connection, transaction, tenant, outlet, actor,
                order, request.OperationId, version + 1, ct);
            if (dispatch.StatusCode != 201)
                return new(dispatch.StatusCode == 200 ? 409 : dispatch.StatusCode,
                    Error: dispatch.Error ?? "Order already dispatched.");

            var ticketIds = dispatch.Tickets!.Select(ticket => ticket.Id).ToArray();
            await using var save = Sql("""
                INSERT INTO public.restaurant_order_round_dispatch_receipts
                (tenant_id,outlet_id,actor_id,operation_id,order_id,draft_version,expected_subtotal,customer_acknowledged,ticket_ids)
                VALUES(@tenant,@outlet,@actor,@operation,@order,@version,@subtotal,@acknowledged,@tickets)
                """);
            save.Parameters.AddWithValue("version", version);
            save.Parameters.AddWithValue("subtotal", subtotal);
            save.Parameters.AddWithValue("acknowledged", request.CustomerAcknowledged);
            save.Parameters.AddWithValue("tickets", ticketIds);
            await save.ExecuteNonQueryAsync(ct);
            return new(200, new OrderRoundReceipt(order, version + 1, ticketIds));
        }, ct);
    }
}
