using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using Microsoft.Extensions.Configuration;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

/// <summary>Staff side of table QR orders. An accepted order is sent exactly like a round staff typed in themselves.</summary>
public sealed partial class OrderRepository : IGuestOrderDeskRepository
{
    /// <summary>Reason kept on the confirmed event of a round that a guest ordered from a table code.</summary>
    private const string GuestQrReason = "guest_qr";

    /// <summary>
    /// True when the order in <paramref name="order"/> came from a table QR code. It reads the order's own history,
    /// so the kitchen keeps working on a database without the QR ordering tables.
    /// </summary>
    internal static string FromGuestQrSql(string order) => $"""
        EXISTS (SELECT 1 FROM public.restaurant_order_events e WHERE e.order_id = {order}.id AND e.tenant_id = {order}.tenant_id
                AND e.outlet_id = {order}.outlet_id AND e.event_type = 'confirmed' AND e.reason = '{GuestQrReason}')
        """;

    private sealed record GuestRequest(string Status, Guid? Session, Guid? Table, decimal Subtotal, string? Problem);

    /// <summary>
    /// Each guest order with the visit it would join and why it cannot be accepted. An order sent during a visit stays with that visit,
    /// even if staff move it to another table. An order sent at a free table joins whatever is open there now, unless a visit came and went in between.
    /// </summary>
    private static readonly string GuestRequestSql = $"""
        SELECT r.id, r.table_id, r.session_id, r.expected_subtotal, r.created_at, r.expires_at,
               CASE WHEN r.status = 'waiting' AND r.expires_at <= now() THEN 'expired' ELSE r.status END AS status,
               coalesce((SELECT string_agg(d.label, ' + ' ORDER BY d.label)
                           FROM public.dining_session_table_assignments a JOIN public.dining_tables d ON d.id = a.table_id
                          WHERE a.session_id = r.session_id AND a.tenant_id = @tenant AND a.outlet_id = @outlet AND a.released_at IS NULL),
                        r.table_label) AS label,
               CASE
                 WHEN r.session_id IS NOT NULL AND s.id IS NULL THEN 'visit_ended'
                 WHEN r.session_id IS NULL AND EXISTS (SELECT 1 FROM public.dining_sessions x
                        WHERE x.table_id = r.table_id AND x.tenant_id = @tenant AND x.outlet_id = @outlet AND x.closed_at > r.created_at) THEN 'visit_ended'
                 WHEN r.session_id IS NULL AND r.table_id IS NULL THEN 'table_removed'
                 WHEN s.id IS NOT NULL AND ({BillIssuedFor("s.id")}) THEN 'bill_issued'
                 WHEN s.id IS NULL AND l.status <> 'available' THEN 'table_unavailable'
               END AS problem
          FROM public.guest_order_requests r
          LEFT JOIN public.live_dining_tables l ON l.table_id = r.table_id AND l.tenant_id = @tenant AND l.outlet_id = @outlet
          LEFT JOIN public.dining_sessions s ON s.tenant_id = @tenant AND s.outlet_id = @outlet AND s.closed_at IS NULL
               AND s.id = coalesce(r.session_id, (SELECT a.session_id FROM public.dining_session_table_assignments a
                     WHERE a.table_id = r.table_id AND a.tenant_id = @tenant AND a.outlet_id = @outlet AND a.released_at IS NULL LIMIT 1))
         WHERE r.tenant_id = @tenant AND r.outlet_id = @outlet
        """;

    public async Task<GuestOrderDesk> WaitingAsync(Guid tenant, Guid outlet, Guid actor, CancellationToken ct)
    {
        try
        {
            await using var connection = await OpenGuestDeskAsync(ct);
            await using var transaction = await connection.BeginTransactionAsync(System.Data.IsolationLevel.ReadCommitted, ct);
            await LiveDiningRepository.Authorize(connection, transaction, tenant, outlet, actor, Permissions.OrdersRead, ct);

            bool enabled;
            await using (var setting = Scoped(connection, transaction, tenant, outlet,
                "SELECT enabled FROM public.outlet_qr_settings WHERE tenant_id = @tenant AND outlet_id = @outlet"))
                enabled = await setting.ExecuteScalarAsync(ct) is true;

            var orders = new List<WaitingGuestOrder>();
            List<GuestOrderLineView> lines = [];
            await using (var command = Scoped(connection, transaction, tenant, outlet, $"""
                SELECT q.id, q.table_id, q.label, q.session_id, q.expected_subtotal, q.created_at, q.expires_at, q.problem,
                       i.item_name, i.variant_name, i.option_names, i.quantity, i.notes, i.unit_price
                  FROM ({GuestRequestSql} AND r.status = 'waiting' AND r.expires_at > now()) q
                  JOIN public.guest_order_request_items i ON i.request_id = q.id AND i.tenant_id = @tenant AND i.outlet_id = @outlet
                 ORDER BY q.created_at, q.id, i.line_number
                """))
            await using (var reader = await command.ExecuteReaderAsync(ct))
                while (await reader.ReadAsync(ct))
                {
                    if (orders.Count == 0 || orders[^1].Id != reader.GetGuid(0))
                    {
                        lines = [];
                        orders.Add(new(reader.GetGuid(0), reader.IsDBNull(1) ? null : reader.GetGuid(1), reader.GetString(2),
                            reader.IsDBNull(3) ? null : reader.GetGuid(3), reader.GetDecimal(4), reader.GetFieldValue<DateTimeOffset>(5),
                            reader.GetFieldValue<DateTimeOffset>(6), reader.IsDBNull(7) ? null : GuestDecisionRules.Problem(reader.GetString(7)), lines));
                    }
                    lines.Add(new(reader.GetString(8), reader.IsDBNull(9) ? null : reader.GetString(9), reader.GetFieldValue<string[]>(10),
                        reader.GetInt32(11), reader.IsDBNull(12) ? null : reader.GetString(12), reader.GetDecimal(13)));
                }
            await transaction.CommitAsync(ct);
            return new(enabled, orders);
        }
        // The QR ordering tables are not in this database yet.
        catch (PostgresException e) when (e.SqlState == PostgresErrorCodes.UndefinedTable) { return new(false, []); }
    }

    public async Task<GuestDecisionResult> AcceptAsync(Guid tenant, Guid outlet, Guid actor, Guid request, bool print, CancellationToken ct)
    {
        var sent = await InSendTransactionAsync(tenant, outlet, actor, async (c, tx) =>
        {
            // Same lock order as every other send: catalog, outlet, then this order.
            await CatalogTransactionLock.AcquireWithOutlet(c, tx, tenant, outlet, ct);
            if (await LockGuestRequestAsync(c, tx, tenant, outlet, request, ct) is not { } order)
                return new(404, Error: "This order was not found.", Code: "not_found");
            // Another staff member accepted it, or the reply to the first tap was lost.
            if (order is { Status: "accepted", Session: { } joined })
                return new(200, await ReadTicket(c, tx, tenant, outlet, joined, ct), Replayed: true);
            if (order.Status != "waiting")
            {
                var decided = GuestDecisionRules.AlreadyDecided(order.Status);
                return new(decided.StatusCode, Error: decided.Error, Code: decided.Code);
            }
            if (order.Problem is { } problem) return new(409, Error: GuestDecisionRules.Problem(problem), Code: problem);

            // The guest agreed to these prices, so the round is refused if the menu now gives another total.
            var round = new SendRoundRequest(request, await GuestLinesAsync(c, tx, tenant, outlet, request, ct), order.Subtotal, print);
            var result = await SendInTransactionAsync(c, tx, tenant, outlet, actor, order.Session ?? Guid.Empty,
                order.Session is null ? order.Table : null, round, ct, GuestQrReason);
            if (result.StatusCode != 201 || result.Ticket is not { } ticket) return GuestRefusal(result);

            await using var accept = Scoped(c, tx, tenant, outlet, """
                UPDATE public.guest_order_requests
                   SET status = 'accepted', order_id = @request, session_id = @session, decided_by = @actor, decided_at = now()
                 WHERE id = @request AND tenant_id = @tenant AND outlet_id = @outlet AND status = 'waiting'
                """);
            accept.Parameters.AddWithValue("request", request);
            accept.Parameters.AddWithValue("session", ticket.SessionId);
            accept.Parameters.AddWithValue("actor", actor);
            if (await accept.ExecuteNonQueryAsync(ct) != 1) return new(409, Error: "This order changed while it was being accepted. Try again.", Code: "round_conflict");
            return result;
        }, ct);
        return new(sent.StatusCode, sent.Ticket?.SessionId, sent.Error, sent.Code);
    }

    public async Task<GuestDecisionResult> DeclineAsync(Guid tenant, Guid outlet, Guid actor, Guid request, string reason, CancellationToken ct)
    {
        try
        {
            await using var connection = await OpenGuestDeskAsync(ct);
            await using var transaction = await connection.BeginTransactionAsync(System.Data.IsolationLevel.ReadCommitted, ct);
            await LiveDiningRepository.AuthorizeAll(connection, transaction, tenant, outlet, actor, [Permissions.OrdersCreate, Permissions.KotCreate], ct);
            if (await LockGuestRequestAsync(connection, transaction, tenant, outlet, request, ct) is not { } order)
                return new(404, Error: "This order was not found.", Code: "not_found");
            if (order.Status == "declined") return new(200);
            if (order.Status != "waiting") return GuestDecisionRules.AlreadyDecided(order.Status);

            await using (var decline = Scoped(connection, transaction, tenant, outlet, """
                UPDATE public.guest_order_requests SET status = 'declined', decline_reason = @reason, decided_by = @actor, decided_at = now()
                 WHERE id = @request AND tenant_id = @tenant AND outlet_id = @outlet
                """))
            {
                decline.Parameters.AddWithValue("request", request);
                decline.Parameters.AddWithValue("reason", reason);
                decline.Parameters.AddWithValue("actor", actor);
                await decline.ExecuteNonQueryAsync(ct);
            }
            await transaction.CommitAsync(ct);
            return new(200);
        }
        catch (PostgresException e) when (e.SqlState == PostgresErrorCodes.UndefinedTable) { return new(404, Error: "This order was not found.", Code: "not_found"); }
    }

    /// <summary>Locks the order, then reads it, so two staff members deciding together see one another's decision.</summary>
    private static async Task<GuestRequest?> LockGuestRequestAsync(NpgsqlConnection c, NpgsqlTransaction tx, Guid tenant, Guid outlet, Guid request, CancellationToken ct)
    {
        await using (var hold = Scoped(c, tx, tenant, outlet,
            "SELECT 1 FROM public.guest_order_requests WHERE id = @request AND tenant_id = @tenant AND outlet_id = @outlet FOR UPDATE"))
        {
            hold.Parameters.AddWithValue("request", request);
            if (await hold.ExecuteScalarAsync(ct) is null) return null;
        }
        await using var read = Scoped(c, tx, tenant, outlet, $"""
            SELECT q.status, q.session_id, q.table_id, q.expected_subtotal, q.problem FROM ({GuestRequestSql} AND r.id = @request) q
            """);
        read.Parameters.AddWithValue("request", request);
        await using var reader = await read.ExecuteReaderAsync(ct);
        return await reader.ReadAsync(ct)
            ? new(reader.GetString(0), reader.IsDBNull(1) ? null : reader.GetGuid(1), reader.IsDBNull(2) ? null : reader.GetGuid(2),
                reader.GetDecimal(3), reader.IsDBNull(4) ? null : reader.GetString(4))
            : null;
    }

    private static async Task<IReadOnlyList<SendRoundLine>> GuestLinesAsync(NpgsqlConnection c, NpgsqlTransaction tx, Guid tenant, Guid outlet, Guid request, CancellationToken ct)
    {
        await using var command = Scoped(c, tx, tenant, outlet, """
            SELECT id, menu_item_id, variant_id, modifier_option_ids, quantity, notes FROM public.guest_order_request_items
             WHERE request_id = @request AND tenant_id = @tenant AND outlet_id = @outlet ORDER BY line_number
            """);
        command.Parameters.AddWithValue("request", request);
        var lines = new List<SendRoundLine>();
        await using var reader = await command.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
            lines.Add(new(reader.GetGuid(0), reader.GetGuid(1), reader.IsDBNull(2) ? null : reader.GetGuid(2), reader.GetFieldValue<Guid[]>(3),
                reader.GetInt32(4), reader.IsDBNull(5) ? null : reader.GetString(5)));
        return lines;
    }

    /// <summary>Staff cannot edit a guest order, so a menu change means declining it and asking the guest to order again.</summary>
    private static SendRoundResult GuestRefusal(SendRoundResult result) => result.Code switch
    {
        "price_changed" or "price_required" => result with { Error = "A price changed after the guest ordered. Decline this order and ask the guest to order again." },
        "item_unavailable" => result with { Error = "A dish in this order is no longer available. Decline this order and ask the guest to choose again." },
        _ => result.StatusCode is 200 or 201 ? new(409, Error: "This order could not be sent. Decline it and ask the guest to order again.", Code: "round_conflict") : result
    };

    private async Task<NpgsqlConnection> OpenGuestDeskAsync(CancellationToken ct)
    {
        var connection = new NpgsqlConnection(configuration.GetConnectionString("DefaultConnection") ?? throw new InvalidOperationException("Missing database connection"));
        await connection.OpenAsync(ct);
        return connection;
    }
}
