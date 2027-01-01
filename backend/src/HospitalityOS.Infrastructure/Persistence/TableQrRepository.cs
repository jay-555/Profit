using HospitalityOS.Application.Abstractions.Tenancy;
using Microsoft.Extensions.Configuration;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

/// <summary>QR codes for the tables of one outlet. Every statement is scoped to the tenant as well as the outlet.</summary>
public sealed class TableQrRepository(IConfiguration configuration) : ITableQrRepository
{
    private readonly string connectionString = configuration.GetConnectionString("DefaultConnection")
        ?? throw new InvalidOperationException("ConnectionStrings:DefaultConnection must be configured.");

    public async Task<TableQrSetup> GetAsync(Guid tenantId, Guid outletId, CancellationToken ct)
    {
        try
        {
            await using var connection = await OpenAsync(ct);
            await using var setting = Command(connection, null,
                "SELECT enabled FROM public.outlet_qr_settings WHERE tenant_id = @tenant AND outlet_id = @outlet", tenantId, outletId);
            var enabled = await setting.ExecuteScalarAsync(ct) is true;
            await using var command = Command(connection, null, """
                SELECT table_id, token, created_at
                  FROM public.dining_table_qr_codes
                 WHERE tenant_id = @tenant AND outlet_id = @outlet AND replaced_at IS NULL
                 ORDER BY table_id
                """, tenantId, outletId);
            var codes = new List<TableQrCode>();
            await using var reader = await command.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct))
                codes.Add(new(reader.GetGuid(0), reader.GetString(1), reader.GetFieldValue<DateTimeOffset>(2)));
            return new(true, enabled, codes);
        }
        catch (PostgresException e) when (e.SqlState == PostgresErrorCodes.UndefinedTable)
        {
            return new(false, false, []);
        }
    }

    public Task<TableQrWriteResult> SetEnabledAsync(Guid tenantId, Guid outletId, Guid userId, bool enabled, CancellationToken ct) =>
        WriteAsync(tenantId, outletId, async (connection, transaction) =>
        {
            await using var command = Command(connection, transaction, """
                INSERT INTO public.outlet_qr_settings (outlet_id, tenant_id, enabled, updated_by)
                VALUES (@outlet, @tenant, @enabled, @user)
                ON CONFLICT (outlet_id) DO UPDATE
                   SET enabled = EXCLUDED.enabled, updated_by = EXCLUDED.updated_by, updated_at = now()
                """, tenantId, outletId);
            command.Parameters.AddWithValue("enabled", enabled);
            command.Parameters.AddWithValue("user", userId);
            await command.ExecuteNonQueryAsync(ct);
            return TableQrWriteResult.Saved;
        }, ct);

    public Task<TableQrWriteResult> CreateMissingCodesAsync(Guid tenantId, Guid outletId, Guid userId, CancellationToken ct) =>
        WriteAsync(tenantId, outletId, async (connection, transaction) =>
        {
            var tables = new List<Guid>();
            await using (var missing = Command(connection, transaction, """
                SELECT d.id
                  FROM public.dining_tables d
                 WHERE d.outlet_id = @outlet
                   AND NOT EXISTS (SELECT 1 FROM public.dining_table_qr_codes q WHERE q.table_id = d.id AND q.replaced_at IS NULL)
                 FOR KEY SHARE OF d
                """, tenantId, outletId))
            await using (var reader = await missing.ExecuteReaderAsync(ct))
                while (await reader.ReadAsync(ct)) tables.Add(reader.GetGuid(0));
            if (tables.Count > 0) await InsertCodesAsync(connection, transaction, tenantId, outletId, userId, tables, ct);
            return TableQrWriteResult.Saved;
        }, ct);

    public Task<TableQrWriteResult> ReplaceCodeAsync(Guid tenantId, Guid outletId, Guid tableId, Guid userId, CancellationToken ct) =>
        WriteAsync(tenantId, outletId, async (connection, transaction) =>
        {
            // Locking the table makes two people replacing the same code take turns.
            await using (var table = Command(connection, transaction,
                "SELECT 1 FROM public.dining_tables WHERE id = @table AND outlet_id = @outlet FOR UPDATE", tenantId, outletId))
            {
                table.Parameters.AddWithValue("table", tableId);
                if (await table.ExecuteScalarAsync(ct) is null) return TableQrWriteResult.UnknownTable;
            }
            await using (var stop = Command(connection, transaction, """
                UPDATE public.dining_table_qr_codes SET replaced_at = now()
                 WHERE table_id = @table AND tenant_id = @tenant AND outlet_id = @outlet AND replaced_at IS NULL
                """, tenantId, outletId))
            {
                stop.Parameters.AddWithValue("table", tableId);
                await stop.ExecuteNonQueryAsync(ct);
            }
            await InsertCodesAsync(connection, transaction, tenantId, outletId, userId, [tableId], ct);
            return TableQrWriteResult.Saved;
        }, ct);

    private static async Task InsertCodesAsync(NpgsqlConnection connection, NpgsqlTransaction transaction,
        Guid tenantId, Guid outletId, Guid userId, IReadOnlyCollection<Guid> tables, CancellationToken ct)
    {
        // A code created at the same moment by someone else wins, so the table still ends up with exactly one.
        await using var insert = Command(connection, transaction, """
            INSERT INTO public.dining_table_qr_codes (tenant_id, outlet_id, table_id, token, created_by)
            SELECT @tenant, @outlet, fresh.table_id, fresh.token, @user
              FROM unnest(@tables, @tokens) AS fresh(table_id, token)
            ON CONFLICT (table_id) WHERE replaced_at IS NULL DO NOTHING
            """, tenantId, outletId);
        insert.Parameters.AddWithValue("user", userId);
        insert.Parameters.AddWithValue("tables", tables.ToArray());
        insert.Parameters.AddWithValue("tokens", tables.Select(_ => TableQrToken.New()).ToArray());
        await insert.ExecuteNonQueryAsync(ct);
    }

    private async Task<TableQrWriteResult> WriteAsync(Guid tenantId, Guid outletId,
        Func<NpgsqlConnection, NpgsqlTransaction, Task<TableQrWriteResult>> write, CancellationToken ct)
    {
        try
        {
            await using var connection = await OpenAsync(ct);
            await using var transaction = await connection.BeginNamedTransactionAsync(ct);
            await using (var outlet = Command(connection, transaction,
                "SELECT 1 FROM public.outlets WHERE id = @outlet AND tenant_id = @tenant AND is_active", tenantId, outletId))
                if (await outlet.ExecuteScalarAsync(ct) is null) return TableQrWriteResult.OutletMissing;
            var result = await write(connection, transaction);
            if (result == TableQrWriteResult.Saved) await transaction.CommitAsync(ct);
            return result;
        }
        catch (PostgresException e) when (e.SqlState == PostgresErrorCodes.UndefinedTable)
        {
            return TableQrWriteResult.NotSetUp;
        }
    }

    private async Task<NpgsqlConnection> OpenAsync(CancellationToken ct)
    {
        var connection = new NpgsqlConnection(connectionString);
        await connection.OpenAsync(ct);
        return connection;
    }

    private static NpgsqlCommand Command(NpgsqlConnection connection, NpgsqlTransaction? transaction, string sql, Guid tenantId, Guid outletId)
    {
        var command = new NpgsqlCommand(sql, connection, transaction);
        command.Parameters.AddWithValue("tenant", tenantId);
        command.Parameters.AddWithValue("outlet", outletId);
        return command;
    }
}
