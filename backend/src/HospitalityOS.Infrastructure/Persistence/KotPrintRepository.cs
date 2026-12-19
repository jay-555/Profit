using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Domain.Constants;
using Microsoft.Extensions.Configuration;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed class KotPrintRepository(IConfiguration configuration) : IKotPrintRepository
{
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
