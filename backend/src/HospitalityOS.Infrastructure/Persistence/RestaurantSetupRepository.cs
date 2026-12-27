using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.DTOs.Tenants;
using HospitalityOS.Application.Services;
using Microsoft.Extensions.Configuration;
using Npgsql;
using NpgsqlTypes;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed class RestaurantSetupRepository : IRestaurantSetupRepository
{
    private readonly string _connectionString;
    private readonly IOutletContext _outletContext;

    public RestaurantSetupRepository(IConfiguration configuration, IOutletContext outletContext)
    {
        _outletContext = outletContext;
        _connectionString = configuration.GetConnectionString("DefaultConnection")
            ?? throw new InvalidOperationException(
                "ConnectionStrings:DefaultConnection must be configured.");
    }

    public async Task<RestaurantSetupDto?> GetAsync(Guid tenantId, CancellationToken cancellationToken = default)
    {
        await using var connection = new NpgsqlConnection(_connectionString);
        await connection.OpenAsync(cancellationToken);
        return await LoadAsync(connection, tenantId, cancellationToken);
    }

    public async Task<RestaurantSetupDto?> SaveAsync(
        Guid tenantId,
        RestaurantSetupWrite write,
        CancellationToken cancellationToken = default)
    {
        await using var connection = new NpgsqlConnection(_connectionString);
        await connection.OpenAsync(cancellationToken);
        await using var transaction = await connection.BeginNamedTransactionAsync(cancellationToken);

        const string updateTenant = """
            UPDATE public.tenants
            SET name = @name,
                legal_name = @legalName,
                pan = @pan,
                currency = @currency,
                timezone = @timezone,
                setup_completed_at = COALESCE(setup_completed_at, now()),
                updated_at = now()
            WHERE id = @tenantId
            RETURNING id;
            """;

        await using (var update = new NpgsqlCommand(updateTenant, connection, transaction))
        {
            update.Parameters.AddWithValue("tenantId", tenantId);
            update.Parameters.AddWithValue("name", write.TradingName);
            update.Parameters.AddWithValue("legalName", (object?)write.LegalName ?? DBNull.Value);
            update.Parameters.AddWithValue("pan", (object?)write.Pan ?? DBNull.Value);
            update.Parameters.AddWithValue("currency", write.Currency);
            update.Parameters.AddWithValue("timezone", write.Timezone);
            await using var updated = await update.ExecuteReaderAsync(cancellationToken);
            if (!await updated.ReadAsync(cancellationToken))
            {
                return null;
            }
        }

        var outletId = await FindPrimaryOutletIdAsync(connection, transaction, tenantId, cancellationToken);
        if (outletId is null)
        {
            if (_outletContext.OutletId.HasValue) return null;
            const string insertOutlet = """
                INSERT INTO public.outlets (
                    tenant_id, name, address, city, state, pincode, phone,
                    gst_number, fssai_number, gst_scheme, tax_mode, invoice_prefix)
                VALUES (
                    @tenantId, @name, @address, @city, @state, @pincode, @phone,
                    @gstNumber, @fssaiNumber, @gstScheme, @taxMode, @invoicePrefix)
                RETURNING id;
                """;
            await using var insert = new NpgsqlCommand(insertOutlet, connection, transaction);
            BindOutlet(insert, tenantId, write);
            outletId = (Guid)(await insert.ExecuteScalarAsync(cancellationToken))!;
        }
        else
        {
            const string updateOutlet = """
                UPDATE public.outlets
                SET name = @name,
                    address = @address,
                    city = @city,
                    state = @state,
                    pincode = @pincode,
                    phone = @phone,
                    gst_number = @gstNumber,
                    fssai_number = @fssaiNumber,
                    gst_scheme = @gstScheme,
                    tax_mode = @taxMode,
                    invoice_prefix = @invoicePrefix,
                    updated_at = now()
                WHERE id = @outletId AND tenant_id = @tenantId AND is_active = true;
                """;
            await using var updateOutletCommand = new NpgsqlCommand(updateOutlet, connection, transaction);
            BindOutlet(updateOutletCommand, tenantId, write);
            updateOutletCommand.Parameters.AddWithValue("outletId", outletId.Value);
            await updateOutletCommand.ExecuteNonQueryAsync(cancellationToken);
        }

        // Only what differs is written, so the activity log shows what changed and not the whole form again.
        await using (var deleteHours = new NpgsqlCommand(
            "DELETE FROM public.outlet_hours WHERE outlet_id = @outletId AND day_of_week <> ALL(@days);",
            connection,
            transaction))
        {
            deleteHours.Parameters.AddWithValue("outletId", outletId.Value);
            deleteHours.Parameters.AddWithValue("days", write.Hours.Select(hour => (short)hour.DayOfWeek).ToArray());
            await deleteHours.ExecuteNonQueryAsync(cancellationToken);
        }

        if (write.Hours.Count > 0)
        {
            const string saveHours = """
                INSERT INTO public.outlet_hours AS saved (outlet_id, day_of_week, open_time, close_time)
                SELECT @outletId, h.day, h.opens, h.closes FROM unnest(@days, @opens, @closes) AS h(day, opens, closes)
                ON CONFLICT (outlet_id, day_of_week) DO UPDATE
                    SET open_time = excluded.open_time, close_time = excluded.close_time
                    WHERE (saved.open_time, saved.close_time) IS DISTINCT FROM (excluded.open_time, excluded.close_time);
                """;
            await using var save = new NpgsqlCommand(saveHours, connection, transaction);
            save.Parameters.AddWithValue("outletId", outletId.Value);
            save.Parameters.AddWithValue("days", write.Hours.Select(hour => (short)hour.DayOfWeek).ToArray());
            save.Parameters.AddWithValue("opens", write.Hours.Select(hour => hour.OpenTime).ToArray());
            save.Parameters.AddWithValue("closes", write.Hours.Select(hour => hour.CloseTime).ToArray());
            await save.ExecuteNonQueryAsync(cancellationToken);
        }

        await using (var deleteClosures = new NpgsqlCommand(
            "DELETE FROM public.outlet_closures WHERE outlet_id = @outletId AND closed_on <> ALL(@days);",
            connection,
            transaction))
        {
            deleteClosures.Parameters.AddWithValue("outletId", outletId.Value);
            deleteClosures.Parameters.AddWithValue("days", write.Closures.Select(closure => DateOnly.Parse(closure.ClosedOn)).ToArray());
            await deleteClosures.ExecuteNonQueryAsync(cancellationToken);
        }

        const string insertClosure = """
            INSERT INTO public.outlet_closures AS saved (outlet_id, closed_on, reason)
            VALUES (@outletId, @closedOn, @reason)
            ON CONFLICT (outlet_id, closed_on) DO UPDATE SET reason = excluded.reason
                WHERE saved.reason IS DISTINCT FROM excluded.reason;
            """;
        foreach (var closure in write.Closures)
        {
            await using var insertClosureCommand = new NpgsqlCommand(insertClosure, connection, transaction);
            insertClosureCommand.Parameters.AddWithValue("outletId", outletId.Value);
            insertClosureCommand.Parameters.Add(new NpgsqlParameter("closedOn", NpgsqlDbType.Date)
            {
                Value = DateOnly.Parse(closure.ClosedOn)
            });
            insertClosureCommand.Parameters.AddWithValue("reason", (object?)closure.Reason ?? DBNull.Value);
            await insertClosureCommand.ExecuteNonQueryAsync(cancellationToken);
        }

        await transaction.CommitAsync(cancellationToken);
        return await LoadAsync(connection, tenantId, cancellationToken);
    }

    private static void BindOutlet(NpgsqlCommand command, Guid tenantId, RestaurantSetupWrite write)
    {
        command.Parameters.AddWithValue("tenantId", tenantId);
        command.Parameters.AddWithValue("name", write.OutletName);
        command.Parameters.AddWithValue("address", (object?)write.Address ?? DBNull.Value);
        command.Parameters.AddWithValue("city", write.City);
        command.Parameters.AddWithValue("state", (object?)write.State ?? DBNull.Value);
        command.Parameters.AddWithValue("pincode", (object?)write.Pincode ?? DBNull.Value);
        command.Parameters.AddWithValue("phone", (object?)write.Phone ?? DBNull.Value);
        command.Parameters.AddWithValue("gstNumber", (object?)write.GstNumber ?? DBNull.Value);
        command.Parameters.AddWithValue("fssaiNumber", (object?)write.FssaiNumber ?? DBNull.Value);
        command.Parameters.AddWithValue("gstScheme", write.GstScheme);
        command.Parameters.AddWithValue("taxMode", write.TaxMode);
        command.Parameters.AddWithValue("invoicePrefix", (object?)write.InvoicePrefix ?? DBNull.Value);
    }

    private async Task<Guid?> FindPrimaryOutletIdAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction transaction,
        Guid tenantId,
        CancellationToken cancellationToken)
    {
        const string sql = """
            SELECT id
            FROM public.outlets
            WHERE tenant_id = @tenantId AND is_active = true
              AND (@selectedOutletId IS NULL OR id = @selectedOutletId)
            ORDER BY created_at, id
            LIMIT 1
            FOR UPDATE;
            """;
        await using var command = new NpgsqlCommand(sql, connection, transaction);
        command.Parameters.AddWithValue("tenantId", tenantId);
        command.Parameters.Add(new NpgsqlParameter("selectedOutletId", NpgsqlDbType.Uuid) { Value = (object?)_outletContext.OutletId ?? DBNull.Value });
        var result = await command.ExecuteScalarAsync(cancellationToken);
        return result is Guid id ? id : null;
    }

    private async Task<RestaurantSetupDto?> LoadAsync(
        NpgsqlConnection connection,
        Guid tenantId,
        CancellationToken cancellationToken)
    {
        const string sql = """
            SELECT
                t.name,
                t.legal_name,
                t.pan,
                t.currency,
                t.timezone,
                t.setup_completed_at,
                o.id,
                o.name,
                o.address,
                o.city,
                o.state,
                o.pincode,
                o.phone,
                o.gst_number,
                o.fssai_number,
                o.gst_scheme,
                o.tax_mode,
                o.invoice_prefix
            FROM public.tenants t
            LEFT JOIN LATERAL (
                SELECT *
                FROM public.outlets
                WHERE tenant_id = t.id AND is_active = true
                  AND (@selectedOutletId IS NULL OR id = @selectedOutletId)
                ORDER BY created_at, id
                LIMIT 1
            ) o ON true
            WHERE t.id = @tenantId;
            """;

        await using var command = new NpgsqlCommand(sql, connection);
        command.Parameters.AddWithValue("tenantId", tenantId);
        command.Parameters.Add(new NpgsqlParameter("selectedOutletId", NpgsqlDbType.Uuid) { Value = (object?)_outletContext.OutletId ?? DBNull.Value });
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        if (!await reader.ReadAsync(cancellationToken))
        {
            return null;
        }

        var completedAt = reader.IsDBNull(5) ? (DateTimeOffset?)null : reader.GetFieldValue<DateTimeOffset>(5);
        var outletId = reader.IsDBNull(6) ? (Guid?)null : reader.GetGuid(6);
        if (_outletContext.OutletId.HasValue && outletId is null) return null;
        var tradingName = reader.GetString(0);
        var legalName = ReadString(reader, 1);
        var pan = ReadString(reader, 2);
        var currency = reader.GetString(3);
        var timezone = reader.GetString(4);
        var outletName = ReadString(reader, 7) ?? string.Empty;
        var address = ReadString(reader, 8);
        var city = ReadString(reader, 9) ?? string.Empty;
        var state = ReadString(reader, 10);
        var pincode = ReadString(reader, 11);
        var phone = ReadString(reader, 12);
        var gstNumber = ReadString(reader, 13);
        var fssaiNumber = ReadString(reader, 14);
        var gstScheme = ReadString(reader, 15) ?? RestaurantSetupService.DefaultGstScheme;
        var taxMode = ReadString(reader, 16) ?? RestaurantSetupService.DefaultTaxMode;
        var invoicePrefix = ReadString(reader, 17);
        await reader.CloseAsync();

        string? openTime = null;
        string? closeTime = null;
        var closures = new List<OutletClosureDto>();
        if (outletId is not null)
        {
            (openTime, closeTime) = await LoadHoursAsync(connection, outletId.Value, cancellationToken);
            closures = await LoadClosuresAsync(connection, outletId.Value, cancellationToken);
        }

        return new RestaurantSetupDto(
            tradingName,
            legalName,
            pan,
            currency,
            timezone,
            city,
            state,
            pincode,
            address,
            phone,
            outletName,
            gstNumber,
            fssaiNumber,
            gstScheme,
            taxMode,
            invoicePrefix,
            openTime,
            closeTime,
            closures,
            completedAt is not null,
            completedAt);
    }

    private static async Task<(string? Open, string? Close)> LoadHoursAsync(
        NpgsqlConnection connection,
        Guid outletId,
        CancellationToken cancellationToken)
    {
        const string sql = """
            SELECT open_time, close_time
            FROM public.outlet_hours
            WHERE outlet_id = @outletId
            ORDER BY day_of_week;
            """;
        await using var command = new NpgsqlCommand(sql, connection);
        command.Parameters.AddWithValue("outletId", outletId);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        string? open = null;
        string? close = null;
        while (await reader.ReadAsync(cancellationToken))
        {
            var rowOpen = reader.GetString(0);
            var rowClose = reader.GetString(1);
            if (open is null)
            {
                open = rowOpen;
                close = rowClose;
                continue;
            }

            if (open != rowOpen || close != rowClose)
            {
                return (open, close);
            }
        }

        return (open, close);
    }

    private static async Task<List<OutletClosureDto>> LoadClosuresAsync(
        NpgsqlConnection connection,
        Guid outletId,
        CancellationToken cancellationToken)
    {
        const string sql = """
            SELECT closed_on, reason
            FROM public.outlet_closures
            WHERE outlet_id = @outletId
            ORDER BY closed_on;
            """;
        await using var command = new NpgsqlCommand(sql, connection);
        command.Parameters.AddWithValue("outletId", outletId);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        var closures = new List<OutletClosureDto>();
        while (await reader.ReadAsync(cancellationToken))
        {
            var closedOn = reader.GetFieldValue<DateOnly>(0).ToString("yyyy-MM-dd");
            closures.Add(new OutletClosureDto(closedOn, reader.IsDBNull(1) ? null : reader.GetString(1)));
        }

        return closures;
    }

    private static string? ReadString(NpgsqlDataReader reader, int ordinal) =>
        reader.IsDBNull(ordinal) ? null : reader.GetString(ordinal);
}
