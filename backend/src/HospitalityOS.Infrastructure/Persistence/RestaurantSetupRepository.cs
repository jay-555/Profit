using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.DTOs.Tenants;
using Microsoft.Extensions.Configuration;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed class RestaurantSetupRepository : IRestaurantSetupRepository
{
    private readonly string _connectionString;

    public RestaurantSetupRepository(IConfiguration configuration)
    {
        _connectionString = configuration.GetConnectionString("DefaultConnection")
            ?? throw new InvalidOperationException(
                "ConnectionStrings:DefaultConnection must be configured.");
    }

    public async Task<RestaurantSetupDto?> GetAsync(Guid tenantId, CancellationToken cancellationToken = default)
    {
        const string sql = """
            SELECT name, city, phone, outlet_name, gst_number, fssai_number, setup_completed_at
            FROM public.tenants
            WHERE id = @tenantId;
            """;

        await using var connection = new NpgsqlConnection(_connectionString);
        await connection.OpenAsync(cancellationToken);
        await using var command = new NpgsqlCommand(sql, connection);
        command.Parameters.AddWithValue("tenantId", tenantId);

        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        if (!await reader.ReadAsync(cancellationToken))
        {
            return null;
        }

        return Map(reader);
    }

    public async Task<RestaurantSetupDto?> SaveAsync(
        Guid tenantId,
        string tradingName,
        string city,
        string? phone,
        string outletName,
        string? gstNumber,
        string? fssaiNumber,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            UPDATE public.tenants
            SET name = @name,
                city = @city,
                phone = @phone,
                outlet_name = @outletName,
                gst_number = @gstNumber,
                fssai_number = @fssaiNumber,
                setup_completed_at = COALESCE(setup_completed_at, now()),
                updated_at = now()
            WHERE id = @tenantId
            RETURNING name, city, phone, outlet_name, gst_number, fssai_number, setup_completed_at;
            """;

        await using var connection = new NpgsqlConnection(_connectionString);
        await connection.OpenAsync(cancellationToken);
        await using var command = new NpgsqlCommand(sql, connection);
        command.Parameters.AddWithValue("tenantId", tenantId);
        command.Parameters.AddWithValue("name", tradingName);
        command.Parameters.AddWithValue("city", city);
        command.Parameters.AddWithValue("phone", (object?)phone ?? DBNull.Value);
        command.Parameters.AddWithValue("outletName", outletName);
        command.Parameters.AddWithValue("gstNumber", (object?)gstNumber ?? DBNull.Value);
        command.Parameters.AddWithValue("fssaiNumber", (object?)fssaiNumber ?? DBNull.Value);

        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        if (!await reader.ReadAsync(cancellationToken))
        {
            return null;
        }

        return Map(reader);
    }

    private static RestaurantSetupDto Map(NpgsqlDataReader reader)
    {
        var completedAt = reader.IsDBNull(6) ? (DateTimeOffset?)null : reader.GetFieldValue<DateTimeOffset>(6);
        return new RestaurantSetupDto(
            reader.GetString(0),
            reader.IsDBNull(1) ? string.Empty : reader.GetString(1),
            reader.IsDBNull(2) ? null : reader.GetString(2),
            reader.IsDBNull(3) ? string.Empty : reader.GetString(3),
            reader.IsDBNull(4) ? null : reader.GetString(4),
            reader.IsDBNull(5) ? null : reader.GetString(5),
            completedAt is not null,
            completedAt);
    }
}
