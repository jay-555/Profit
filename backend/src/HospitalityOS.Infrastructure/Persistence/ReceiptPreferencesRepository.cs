using HospitalityOS.Application.Abstractions.Tenancy;
using Microsoft.Extensions.Configuration;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed class ReceiptPreferencesRepository(IConfiguration configuration) : IReceiptPreferencesRepository
{
    private readonly string connectionString = configuration.GetConnectionString("DefaultConnection")
        ?? throw new InvalidOperationException("ConnectionStrings:DefaultConnection must be configured.");
    public Task<ReceiptPreferences?> GetAsync(Guid tenantId, CancellationToken ct) => ExecuteAsync(tenantId, null, ct);
    public Task<ReceiptPreferences?> SaveAsync(Guid tenantId, ReceiptPreferences preferences, CancellationToken ct) => ExecuteAsync(tenantId, preferences, ct);
    private async Task<ReceiptPreferences?> ExecuteAsync(Guid tenantId, ReceiptPreferences? value, CancellationToken ct)
    {
        await using var connection = new NpgsqlConnection(connectionString);
        await connection.OpenAsync(ct);
        const string columns = "receipt_paper_width, receipt_footer, receipt_show_payment";
        var sql = value is null ? $"SELECT {columns} FROM public.tenants WHERE id = @tenantId"
            : $"UPDATE public.tenants SET receipt_paper_width = @width, receipt_footer = @footer, receipt_show_payment = @payment, updated_at = now() WHERE id = @tenantId RETURNING {columns}";
        await using var command = new NpgsqlCommand(sql, connection);
        command.Parameters.AddWithValue("tenantId", tenantId);
        if (value is not null)
        {
            command.Parameters.AddWithValue("width", value.PaperWidth);
            command.Parameters.AddWithValue("footer", value.Footer);
            command.Parameters.AddWithValue("payment", value.ShowPayment);
        }
        await using var reader = await command.ExecuteReaderAsync(ct);
        return await reader.ReadAsync(ct) ? new ReceiptPreferences(reader.GetInt32(0), reader.GetString(1), reader.GetBoolean(2)) : null;
    }
}
