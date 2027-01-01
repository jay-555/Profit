using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.DTOs.Tenants;
using HospitalityOS.Application.Services;
using Microsoft.Extensions.Configuration;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed class DiningSetupRepository : IDiningSetupRepository
{
    private readonly string _connectionString;
    private readonly IOutletContext _outletContext;

    public DiningSetupRepository(IConfiguration configuration, IOutletContext outletContext)
    {
        _outletContext = outletContext;
        _connectionString = configuration.GetConnectionString("DefaultConnection")
            ?? throw new InvalidOperationException(
                "ConnectionStrings:DefaultConnection must be configured.");
    }

    public async Task<DiningCommandResult> GetAsync(Guid tenantId, CancellationToken cancellationToken = default)
    {
        await using var connection = await OpenAsync(cancellationToken);
        return await LoadAsync(connection, null, tenantId, cancellationToken);
    }

    public Task<DiningCommandResult> AddAreaAsync(Guid tenantId, string name, CancellationToken cancellationToken = default) =>
        ChangeAsync(tenantId, async (connection, transaction, outletId, _) =>
        {
            const string sql = """
                INSERT INTO public.dining_areas (outlet_id, name)
                VALUES (@outletId, @name);
                """;
            await using var command = new NpgsqlCommand(sql, connection, transaction);
            command.Parameters.AddWithValue("outletId", outletId);
            command.Parameters.AddWithValue("name", name);
            await command.ExecuteNonQueryAsync(cancellationToken);
        }, cancellationToken);

    public Task<DiningCommandResult> RenameAreaAsync(
        Guid tenantId,
        Guid areaId,
        string name,
        CancellationToken cancellationToken = default) =>
        ChangeAsync(tenantId, async (connection, transaction, outletId, _) =>
        {
            const string sql = """
                UPDATE public.dining_areas
                SET name = @name, updated_at = now()
                WHERE id = @areaId AND outlet_id = @outletId;
                """;
            await using var command = new NpgsqlCommand(sql, connection, transaction);
            command.Parameters.AddWithValue("areaId", areaId);
            command.Parameters.AddWithValue("outletId", outletId);
            command.Parameters.AddWithValue("name", name);
            if (await command.ExecuteNonQueryAsync(cancellationToken) == 0)
            {
                throw new DiningWriteException(DiningStatus.NotFound, DiningSetupService.AreaNotFoundMessage);
            }
        }, cancellationToken);

    public Task<DiningCommandResult> DeleteAreaAsync(Guid tenantId, Guid areaId, CancellationToken cancellationToken = default) =>
        ChangeAsync(tenantId, async (connection, transaction, outletId, _) =>
        {
            const string countSql = """
                SELECT COUNT(*)
                FROM public.dining_tables
                WHERE area_id = @areaId AND outlet_id = @outletId;
                """;
            await using (var count = new NpgsqlCommand(countSql, connection, transaction))
            {
                count.Parameters.AddWithValue("areaId", areaId);
                count.Parameters.AddWithValue("outletId", outletId);
                var tables = (long)(await count.ExecuteScalarAsync(cancellationToken) ?? 0L);
                if (tables > 0)
                {
                    throw new DiningWriteException(DiningStatus.HasTables, DiningSetupService.AreaHasTablesMessage);
                }
            }

            const string sql = """
                DELETE FROM public.dining_areas
                WHERE id = @areaId AND outlet_id = @outletId;
                """;
            await using var command = new NpgsqlCommand(sql, connection, transaction);
            command.Parameters.AddWithValue("areaId", areaId);
            command.Parameters.AddWithValue("outletId", outletId);
            if (await command.ExecuteNonQueryAsync(cancellationToken) == 0)
            {
                throw new DiningWriteException(DiningStatus.NotFound, DiningSetupService.AreaNotFoundMessage);
            }
        }, cancellationToken);

    public Task<DiningCommandResult> AddTableAsync(
        Guid tenantId,
        Guid areaId,
        string label,
        int seats,
        CancellationToken cancellationToken = default) =>
        AddTablesAsync(tenantId, areaId, [label], seats, cancellationToken);

    public Task<DiningCommandResult> UpdateTableAsync(
        Guid tenantId,
        Guid tableId,
        Guid areaId,
        string label,
        int seats,
        CancellationToken cancellationToken = default) =>
        ChangeAsync(tenantId, async (connection, transaction, outletId, _) =>
        {
            const string areaSql = """
                SELECT 1 FROM public.dining_areas
                WHERE id = @areaId AND outlet_id = @outletId;
                """;
            await using (var area = new NpgsqlCommand(areaSql, connection, transaction))
            {
                area.Parameters.AddWithValue("areaId", areaId);
                area.Parameters.AddWithValue("outletId", outletId);
                if (await area.ExecuteScalarAsync(cancellationToken) is null)
                {
                    throw new DiningWriteException(DiningStatus.NotFound, DiningSetupService.AreaNotFoundMessage);
                }
            }

            const string sql = """
                UPDATE public.dining_tables
                SET area_id = @areaId, label = @label, seats = @seats, updated_at = now()
                WHERE id = @tableId AND outlet_id = @outletId;
                """;
            await using var command = new NpgsqlCommand(sql, connection, transaction);
            command.Parameters.AddWithValue("tableId", tableId);
            command.Parameters.AddWithValue("areaId", areaId);
            command.Parameters.AddWithValue("outletId", outletId);
            command.Parameters.AddWithValue("label", label);
            command.Parameters.AddWithValue("seats", seats);
            if (await command.ExecuteNonQueryAsync(cancellationToken) == 0)
            {
                throw new DiningWriteException(DiningStatus.NotFound, DiningSetupService.TableNotFoundMessage);
            }
        }, cancellationToken);

    public Task<DiningCommandResult> DeleteTableAsync(
        Guid tenantId,
        Guid tableId,
        CancellationToken cancellationToken = default) =>
        ChangeAsync(tenantId, async (connection, transaction, outletId, _) =>
        {
            const string sql = """
                DELETE FROM public.dining_tables
                WHERE id = @tableId AND outlet_id = @outletId;
                """;
            await using var command = new NpgsqlCommand(sql, connection, transaction);
            command.Parameters.AddWithValue("tableId", tableId);
            command.Parameters.AddWithValue("outletId", outletId);
            if (await command.ExecuteNonQueryAsync(cancellationToken) == 0)
            {
                throw new DiningWriteException(DiningStatus.NotFound, DiningSetupService.TableNotFoundMessage);
            }
        }, cancellationToken);

    public Task<DiningCommandResult> AddTablesAsync(
        Guid tenantId,
        Guid areaId,
        IReadOnlyList<string> labels,
        int seats,
        CancellationToken cancellationToken = default) =>
        ChangeAsync(tenantId, async (connection, transaction, outletId, _) =>
        {
            const string areaSql = """
                SELECT 1 FROM public.dining_areas
                WHERE id = @areaId AND outlet_id = @outletId;
                """;
            await using (var area = new NpgsqlCommand(areaSql, connection, transaction))
            {
                area.Parameters.AddWithValue("areaId", areaId);
                area.Parameters.AddWithValue("outletId", outletId);
                if (await area.ExecuteScalarAsync(cancellationToken) is null)
                {
                    throw new DiningWriteException(DiningStatus.NotFound, DiningSetupService.AreaNotFoundMessage);
                }
            }

            const string sql = """
                INSERT INTO public.dining_tables (outlet_id, area_id, label, seats)
                VALUES (@outletId, @areaId, @label, @seats);
                """;
            foreach (var label in labels)
            {
                await using var command = new NpgsqlCommand(sql, connection, transaction);
                command.Parameters.AddWithValue("outletId", outletId);
                command.Parameters.AddWithValue("areaId", areaId);
                command.Parameters.AddWithValue("label", label);
                command.Parameters.AddWithValue("seats", seats);
                await command.ExecuteNonQueryAsync(cancellationToken);
            }
        }, cancellationToken);

    private async Task<DiningCommandResult> ChangeAsync(
        Guid tenantId,
        Func<NpgsqlConnection, NpgsqlTransaction, Guid, CancellationToken, Task> change,
        CancellationToken cancellationToken)
    {
        await using var connection = await OpenAsync(cancellationToken);
        await using var transaction = await connection.BeginNamedTransactionAsync(cancellationToken);
        var outletId = await FindOutletIdAsync(connection, transaction, tenantId, cancellationToken);
        if (outletId is null)
        {
            var tenantExists = await TenantExistsAsync(connection, transaction, tenantId, cancellationToken);
            return tenantExists
                ? new DiningCommandResult(DiningStatus.OutletMissing, ErrorMessage: DiningSetupService.OutletMissingMessage)
                : new DiningCommandResult(DiningStatus.TenantMissing);
        }

        try
        {
            await change(connection, transaction, outletId.Value, cancellationToken);
            await transaction.CommitAsync(cancellationToken);
        }
        catch (DiningWriteException exception)
        {
            return new DiningCommandResult(exception.Status, ErrorMessage: exception.Message);
        }
        catch (PostgresException exception) when (exception.SqlState == PostgresErrorCodes.UniqueViolation)
        {
            return new DiningCommandResult(DiningStatus.Conflict, ErrorMessage: DiningSetupService.DuplicateTableMessage);
        }

        return await LoadAsync(connection, null, tenantId, cancellationToken);
    }

    private async Task<NpgsqlConnection> OpenAsync(CancellationToken cancellationToken)
    {
        var connection = new NpgsqlConnection(_connectionString);
        await connection.OpenAsync(cancellationToken);
        return connection;
    }

    private async Task<DiningCommandResult> LoadAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction? transaction,
        Guid tenantId,
        CancellationToken cancellationToken)
    {
        var outletId = await FindOutletIdAsync(connection, transaction, tenantId, cancellationToken);
        if (outletId is null)
        {
            var tenantExists = await TenantExistsAsync(connection, transaction, tenantId, cancellationToken);
            return tenantExists
                ? new DiningCommandResult(DiningStatus.OutletMissing, Floor: new DiningFloorDto([]), ErrorMessage: DiningSetupService.OutletMissingMessage)
                : new DiningCommandResult(DiningStatus.TenantMissing);
        }

        const string sql = """
            SELECT a.id, a.name, t.id, t.label, t.seats
            FROM public.dining_areas a
            LEFT JOIN public.dining_tables t ON t.area_id = a.id AND t.outlet_id = a.outlet_id
            WHERE a.outlet_id = @outletId
            ORDER BY a.created_at, a.name, t.created_at, t.label;
            """;
        await using var command = new NpgsqlCommand(sql, connection, transaction);
        command.Parameters.AddWithValue("outletId", outletId.Value);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        var areas = new List<DiningAreaDto>();
        var tables = new List<DiningTableDto>();
        Guid? currentArea = null;
        string currentName = string.Empty;
        while (await reader.ReadAsync(cancellationToken))
        {
            var areaId = reader.GetGuid(0);
            if (currentArea != areaId)
            {
                if (currentArea is not null)
                {
                    areas.Add(new DiningAreaDto(currentArea.Value, currentName, tables.ToArray()));
                    tables = [];
                }

                currentArea = areaId;
                currentName = reader.GetString(1);
            }

            if (!reader.IsDBNull(2))
            {
                tables.Add(new DiningTableDto(reader.GetGuid(2), reader.GetString(3), reader.GetInt32(4)));
            }
        }

        if (currentArea is not null)
        {
            areas.Add(new DiningAreaDto(currentArea.Value, currentName, tables.ToArray()));
        }

        return new DiningCommandResult(DiningStatus.Ok, new DiningFloorDto(areas));
    }

    private async Task<Guid?> FindOutletIdAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction? transaction,
        Guid tenantId,
        CancellationToken cancellationToken)
    {
        const string sql = """
            SELECT id
            FROM public.outlets
            WHERE tenant_id = @tenantId AND id = @selectedOutletId AND is_active = true;
            """;
        await using var command = new NpgsqlCommand(sql, connection, transaction);
        command.Parameters.AddWithValue("tenantId", tenantId);
        if (_outletContext.OutletId is not Guid selectedOutletId) return null;
        command.Parameters.AddWithValue("selectedOutletId", selectedOutletId);
        var result = await command.ExecuteScalarAsync(cancellationToken);
        return result is Guid id ? id : null;
    }

    private static async Task<bool> TenantExistsAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction? transaction,
        Guid tenantId,
        CancellationToken cancellationToken)
    {
        const string sql = "SELECT 1 FROM public.tenants WHERE id = @tenantId;";
        await using var command = new NpgsqlCommand(sql, connection, transaction);
        command.Parameters.AddWithValue("tenantId", tenantId);
        return await command.ExecuteScalarAsync(cancellationToken) is not null;
    }

    private sealed class DiningWriteException : Exception
    {
        public DiningWriteException(DiningStatus status, string message) : base(message)
        {
            Status = status;
        }

        public DiningStatus Status { get; }
    }
}
