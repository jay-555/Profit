using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Domain.Constants;
using Microsoft.Extensions.Configuration;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed class KotPrintRepository(IConfiguration configuration) : IKotPrintRepository
{
    public async Task<PrintQueueResult> QueueAsync(Guid tenant, Guid outlet, Guid actor, int limit, CancellationToken ct)
    {
        try
        {
            var connectionString = configuration.GetConnectionString("DefaultConnection");
            if (string.IsNullOrWhiteSpace(connectionString)) return new(503, Error: "Print schema unavailable.");
            await using var c = new NpgsqlConnection(connectionString);
            await c.OpenAsync(ct);
            await using var tx = await c.BeginTransactionAsync(ct);
            await LiveDiningRepository.Authorize(c, tx, tenant, outlet, actor, Permissions.KotRead, ct);
            var heads = new List<(Guid Job, string Kind, int Attempt, Guid Ticket, DateTimeOffset At, string Station, int Number, string Tables, Guid Operation, string? Waiter, bool GuestQr)>();
            await using (var cmd = Sql(c, tx, tenant, outlet, $"""
                SELECT j.id,j.kind,j.attempt,j.ticket_id,j.created_at,t.station_name,
                  (SELECT count(*) FROM public.restaurant_orders x WHERE x.session_id=o.session_id AND x.tenant_id=o.tenant_id AND x.outlet_id=o.outlet_id
                     AND x.status<>'draft' AND (x.created_at,x.id)<=(o.created_at,o.id))::int,
                  coalesce(
                    (SELECT string_agg(DISTINCT d.label,', ') FROM public.dining_session_table_assignments a JOIN public.dining_tables d ON d.id=a.table_id WHERE a.session_id=o.session_id AND (a.released_at IS NULL OR a.released_at=s.closed_at)),
                    CASE WHEN to_jsonb(s)->>'service_mode'='delivery' THEN
                      'Delivery '||COALESCE(to_jsonb(s)->>'token_number','')
                      || CASE WHEN COALESCE((to_jsonb(tn)->>'receipt_show_customer')::boolean,true) AND rc.display_name IS NOT NULL THEN ' · '||rc.display_name ELSE '' END
                      || CASE WHEN COALESCE((to_jsonb(tn)->>'receipt_show_customer')::boolean,true) AND rc.phone IS NOT NULL THEN ' · '||rc.phone ELSE '' END
                      || CASE WHEN COALESCE((to_jsonb(tn)->>'receipt_show_delivery_address')::boolean,true) AND to_jsonb(s)->>'delivery_address' IS NOT NULL THEN ' · '||(to_jsonb(s)->>'delivery_address') ELSE '' END
                    WHEN to_jsonb(s)->>'service_mode'='takeaway' THEN 'Token '||COALESCE(to_jsonb(s)->>'token_number','')
                    ELSE '' END),
                  j.operation_id,
                  CASE WHEN COALESCE((to_jsonb(tn)->>'receipt_show_waiter')::boolean,true)
                            AND NULLIF(to_jsonb(s)->>'waiter_member_id','') IS NOT NULL THEN
                    (SELECT COALESCE(NULLIF(btrim(pr.full_name),''), NULLIF(btrim(pr.email),''), initcap(replace(m.role,'_',' ')))
                     FROM public.tenant_members m LEFT JOIN public.profiles pr ON pr.id=m.user_id
                     WHERE m.id=NULLIF(to_jsonb(s)->>'waiter_member_id','')::uuid AND m.tenant_id=s.tenant_id)
                  ELSE NULL END,
                  {OrderRepository.FromGuestQrSql("o")}
                FROM public.restaurant_kot_print_jobs j
                JOIN public.restaurant_kot_tickets t ON t.id=j.ticket_id AND t.tenant_id=j.tenant_id AND t.outlet_id=j.outlet_id
                JOIN public.restaurant_orders o ON o.id=t.order_id AND o.tenant_id=t.tenant_id AND o.outlet_id=t.outlet_id
                JOIN public.dining_sessions s ON s.id=o.session_id AND s.tenant_id=o.tenant_id AND s.outlet_id=o.outlet_id
                JOIN public.tenants tn ON tn.id=o.tenant_id
                LEFT JOIN public.dining_session_customers sc ON sc.session_id=s.id AND sc.tenant_id=s.tenant_id AND sc.outlet_id=s.outlet_id
                LEFT JOIN public.restaurant_customers rc ON rc.id=sc.customer_id AND rc.tenant_id=s.tenant_id
                WHERE j.tenant_id=@tenant AND j.outlet_id=@outlet AND j.status='queued'
                ORDER BY j.created_at,j.id LIMIT @limit
                """, ("limit", Math.Clamp(limit, 1, 50))))
            await using (var rd = await cmd.ExecuteReaderAsync(ct))
                while (await rd.ReadAsync(ct))
                    heads.Add((rd.GetGuid(0), rd.GetString(1), rd.GetInt32(2), rd.GetGuid(3), rd.GetFieldValue<DateTimeOffset>(4), rd.GetString(5), rd.GetInt32(6), rd.GetString(7), rd.GetGuid(8), rd.IsDBNull(9) ? null : rd.GetString(9), rd.GetBoolean(10)));
            var slips = new List<PrintSlip>();
            foreach (var h in heads)
            {
                var lines = new List<SlipLine>();
                // A cancelled slip lists what was cancelled by that very action; a kitchen slip lists what was still
                // to be cooked when it was asked for. Later cancels have their own slip, so counting them here too would take them off twice.
                var sql = h.Kind == "cancelled"
                    ? """
                      SELECT x.quantity,i.item_name,i.variant_name,x.note,'[]'::text
                      FROM public.restaurant_order_item_cancellations x JOIN public.restaurant_order_items i ON i.id=x.order_item_id
                      WHERE x.tenant_id=@tenant AND x.outlet_id=@outlet AND x.operation_id=@operation ORDER BY x.created_at,x.id
                      """
                    : $"""
                      SELECT q.quantity,q.item_name,q.variant_name,q.notes,q.modifiers::text
                      FROM (SELECT l.id,l.quantity-{KotRepository.CancelledBefore("x.created_at<=@at")} AS quantity,l.item_name,l.variant_name,l.notes,l.modifiers
                            FROM public.restaurant_kot_lines l WHERE l.tenant_id=@tenant AND l.outlet_id=@outlet AND l.ticket_id=@ticket) q
                      WHERE q.quantity>0 ORDER BY q.item_name,q.id
                      """;
                await using var cmd = Sql(c, tx, tenant, outlet, sql, ("ticket", h.Ticket), ("operation", h.Operation), ("at", h.At));
                await using var rd = await cmd.ExecuteReaderAsync(ct);
                while (await rd.ReadAsync(ct))
                    lines.Add(new(rd.GetInt32(0), rd.GetString(1), rd.IsDBNull(2) ? null : rd.GetString(2), rd.IsDBNull(3) ? null : rd.GetString(3), Modifiers(rd.GetString(4))));
                slips.Add(new(h.Job, h.Kind, h.Attempt, h.Ticket, h.Number, h.Station, h.Tables, h.At, lines, h.Waiter, h.GuestQr));
            }
            return new(200, slips);
        }
        catch (LiveDiningAccessException) { return new(403, Error: "You do not have permission to print."); }
        catch (PostgresException ex) when (ex.SqlState is PostgresErrorCodes.UndefinedTable or PostgresErrorCodes.UndefinedColumn) { return new(503, Error: "Print schema unavailable."); }
        catch (NpgsqlException) { return new(503, Error: "Print schema unavailable."); }
    }

    private static IReadOnlyList<string> Modifiers(string json)
    {
        try
        {
            using var doc = System.Text.Json.JsonDocument.Parse(json);
            return doc.RootElement.ValueKind != System.Text.Json.JsonValueKind.Array ? [] : doc.RootElement.EnumerateArray()
                .Select(m => m.TryGetProperty("optionName", out var o) ? o.GetString() : null).Where(x => !string.IsNullOrWhiteSpace(x)).Select(x => x!).ToList();
        }
        catch (System.Text.Json.JsonException) { return []; }
    }

    public Task<PrintJobResult> PrintAsync(Guid tenant, Guid outlet, Guid actor, Guid ticketId, Guid operationId, string outcome, CancellationToken ct)
        => Run(tenant, outlet, actor, async (c, tx) =>
        {
            if (ticketId == Guid.Empty || operationId == Guid.Empty || PrintJobPolicy.Next(null, outcome) is null)
                return new PrintJobResult(400, Error: "Provide a ticket, operation and a printed or failed outcome.");
            await using (var ticket = Sql(c, tx, tenant, outlet, "SELECT id FROM public.restaurant_kot_tickets WHERE id=@ticket AND tenant_id=@tenant AND outlet_id=@outlet",
                ("ticket", ticketId)))
                if (await ticket.ExecuteScalarAsync(ct) is null) return new PrintJobResult(404, Error: "Kitchen ticket not found.");
            return await Save(c, tx, tenant, outlet, actor, ticketId, operationId, null, outcome, ct);
        }, ct);

    public Task<PrintJobResult> RetryAsync(Guid tenant, Guid outlet, Guid actor, Guid jobId, string outcome, CancellationToken ct)
        => Run(tenant, outlet, actor, async (c, tx) =>
        {
            await using var current = Sql(c, tx, tenant, outlet, "SELECT id,ticket_id,status,attempt,operation_id FROM public.restaurant_kot_print_jobs WHERE id=@id AND tenant_id=@tenant AND outlet_id=@outlet FOR UPDATE",
                ("id", jobId));
            await using var reader = await current.ExecuteReaderAsync(ct);
            if (!await reader.ReadAsync(ct)) return new PrintJobResult(404, Error: "Print job not found.");
            var job = Read(reader);
            await reader.CloseAsync();
            var next = PrintJobPolicy.Next(job.Status, outcome);
            if (next is null) return new PrintJobResult(409, Error: "This ticket was already printed. Reprint starts a new attempt only after a failure.");
            if (next == job.Status) return new PrintJobResult(200, job);
            await using var update = Sql(c, tx, tenant, outlet, """
                UPDATE public.restaurant_kot_print_jobs SET status=@status, attempt=attempt+1
                WHERE id=@id AND tenant_id=@tenant AND outlet_id=@outlet
                RETURNING id,ticket_id,status,attempt,operation_id
                """, ("status", next), ("id", jobId));
            await using var saved = await update.ExecuteReaderAsync(ct);
            await saved.ReadAsync(ct);
            return new PrintJobResult(200, Read(saved));
        }, ct);

    private static async Task<PrintJobResult> Save(NpgsqlConnection c, NpgsqlTransaction tx, Guid tenant, Guid outlet, Guid actor, Guid ticketId, Guid operationId, Guid? jobId, string outcome, CancellationToken ct)
    {
        await using var existing = Sql(c, tx, tenant, outlet, "SELECT id,ticket_id,status,attempt,operation_id FROM public.restaurant_kot_print_jobs WHERE tenant_id=@tenant AND outlet_id=@outlet AND operation_id=@op FOR UPDATE",
            ("op", operationId));
        await using var reader = await existing.ExecuteReaderAsync(ct);
        if (await reader.ReadAsync(ct))
        {
            var job = Read(reader);
            await reader.CloseAsync();
            if (job.TicketId != ticketId) return new PrintJobResult(409, Error: "This print operation was already used for another ticket.");
            var next = PrintJobPolicy.Next(job.Status, outcome);
            if (next is null) return new PrintJobResult(409, Error: "This print operation does not match the recorded result.");
            if (next == job.Status) return new PrintJobResult(200, job);
            await using var update = Sql(c, tx, tenant, outlet, "UPDATE public.restaurant_kot_print_jobs SET status=@status, attempt=attempt+1 WHERE id=@id RETURNING id,ticket_id,status,attempt,operation_id",
                ("status", next), ("id", job.Id));
            await using var saved = await update.ExecuteReaderAsync(ct);
            await saved.ReadAsync(ct);
            return new PrintJobResult(200, Read(saved));
        }
        await reader.CloseAsync();
        var id = jobId ?? Guid.NewGuid();
        await using var insert = Sql(c, tx, tenant, outlet, """
            INSERT INTO public.restaurant_kot_print_jobs(id,tenant_id,outlet_id,ticket_id,operation_id,status,created_by)
            VALUES (@id,@tenant,@outlet,@ticket,@op,@status,@actor)
            RETURNING id,ticket_id,status,attempt,operation_id
            """, ("id", id), ("ticket", ticketId), ("op", operationId), ("status", outcome));
        await using var created = await insert.ExecuteReaderAsync(ct);
        await created.ReadAsync(ct);
        return new PrintJobResult(201, Read(created));
    }

    private async Task<PrintJobResult> Run(Guid tenant, Guid outlet, Guid actor, Func<NpgsqlConnection, NpgsqlTransaction, Task<PrintJobResult>> work, CancellationToken ct)
    {
        try
        {
            var connectionString = configuration.GetConnectionString("DefaultConnection");
            if (string.IsNullOrWhiteSpace(connectionString)) return new(503, Error: "Print schema unavailable.");
            await using var c = new NpgsqlConnection(connectionString);
            await c.OpenAsync(ct);
            await using var tx = await c.BeginTransactionAsync(ct);
            await LiveDiningRepository.Authorize(c, tx, tenant, outlet, actor, Permissions.KotRead, ct);
            var result = await work(c, tx);
            if (result.StatusCode is 200 or 201) await tx.CommitAsync(ct);
            return result;
        }
        catch (LiveDiningAccessException) { return new(403, Error: "You do not have permission to print this ticket."); }
        catch (PostgresException ex) when (ex.SqlState == PostgresErrorCodes.UndefinedTable) { return new(503, Error: "Print schema unavailable."); }
        catch (NpgsqlException) { return new(503, Error: "Print schema unavailable."); }
    }

    private static NpgsqlCommand Sql(NpgsqlConnection c, NpgsqlTransaction tx, Guid tenant, Guid outlet, string sql, params (string Name, object Value)[] extra)
    {
        var cmd = new NpgsqlCommand(sql, c, tx);
        cmd.Parameters.AddWithValue("tenant", tenant);
        cmd.Parameters.AddWithValue("outlet", outlet);
        foreach (var (name, value) in extra) cmd.Parameters.AddWithValue(name, value);
        return cmd;
    }

    private static PrintJobRecord Read(NpgsqlDataReader reader) =>
        new(reader.GetGuid(0), reader.GetGuid(1), reader.GetString(2), reader.GetInt32(3), reader.GetGuid(4));
}
