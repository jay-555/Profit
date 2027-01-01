using HospitalityOS.Application.Abstractions.Tenancy;
using Microsoft.Extensions.Configuration;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed class PaymentPreferencesRepository(IConfiguration configuration) : IPaymentPreferencesRepository
{
    private readonly string _connectionString = configuration.GetConnectionString("DefaultConnection")
        ?? throw new InvalidOperationException("ConnectionStrings:DefaultConnection must be configured.");

    public Task<PaymentPreferences?> GetAsync(Guid tenantId, CancellationToken cancellationToken)
        => ExecuteAsync(tenantId, null, cancellationToken);

    public Task<PaymentPreferences?> SaveAsync(Guid tenantId, PaymentPreferences preferences, CancellationToken cancellationToken)
        => ExecuteAsync(tenantId, preferences, cancellationToken);

    private async Task<PaymentPreferences?> ExecuteAsync(Guid tenantId, PaymentPreferences? preferences, CancellationToken cancellationToken)
    {
        await using var connection = new NpgsqlConnection(_connectionString);
        await connection.OpenAsync(cancellationToken);
        // Read by name through to_jsonb: null means the other payment and tips update is not applied yet.
        const string columns = "payment_cash, payment_upi, payment_debit_card, payment_credit_card, (to_jsonb(tenants)->>'payment_other')::boolean";
        var other = false;
        if (preferences?.Other is not null)
        {
            await using var check = new NpgsqlCommand("SELECT to_jsonb(t)->'payment_other' IS NOT NULL FROM public.tenants t WHERE id = @tenantId", connection);
            check.Parameters.AddWithValue("tenantId", tenantId);
            other = await check.ExecuteScalarAsync(cancellationToken) is true;
        }
        var sql = preferences is null
            ? $"SELECT {columns} FROM public.tenants WHERE id = @tenantId"
            : $"UPDATE public.tenants SET payment_cash = @cash, payment_upi = @upi, payment_debit_card = @debit, payment_credit_card = @credit{(other ? ", payment_other = @other" : "")}, updated_at = now() WHERE id = @tenantId RETURNING {columns}";
        await using var transaction = preferences is null ? null : await connection.BeginNamedTransactionAsync(cancellationToken);
        await using var command = new NpgsqlCommand(sql, connection, transaction);
        command.Parameters.AddWithValue("tenantId", tenantId);
        if (preferences is not null)
        {
            command.Parameters.AddWithValue("cash", preferences.Cash);
            command.Parameters.AddWithValue("upi", preferences.Upi);
            command.Parameters.AddWithValue("debit", preferences.DebitCard);
            command.Parameters.AddWithValue("credit", preferences.CreditCard);
            if (other) command.Parameters.AddWithValue("other", preferences.Other!.Value);
        }
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        var saved = await reader.ReadAsync(cancellationToken)
            ? new PaymentPreferences(reader.GetBoolean(0), reader.GetBoolean(1), reader.GetBoolean(2), reader.GetBoolean(3), reader.IsDBNull(4) ? null : reader.GetBoolean(4))
            : null;
        await reader.DisposeAsync();
        if (transaction is not null) await transaction.CommitAsync(cancellationToken);
        return saved;
    }
}
