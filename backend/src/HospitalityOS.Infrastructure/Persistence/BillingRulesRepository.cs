using HospitalityOS.Application.Billing;
using Microsoft.Extensions.Configuration;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

/// <summary>Reads and saves the owner's bill rules. Returns rules with Configured=false until the SQL update is applied.</summary>
public sealed class BillingRulesRepository(IConfiguration configuration) : IBillingRulesRepository
{
    private readonly string _connectionString = configuration.GetConnectionString("DefaultConnection")
        ?? throw new InvalidOperationException("ConnectionStrings:DefaultConnection must be configured.");

    public async Task<BillingRules?> GetAsync(Guid tenantId, CancellationToken ct)
    {
        await using var connection = new NpgsqlConnection(_connectionString);
        await connection.OpenAsync(ct);
        await using var cmd = new NpgsqlCommand(BillingRepository.RulesSql, connection);
        cmd.Parameters.AddWithValue("tenant", tenantId);
        await using var reader = await cmd.ExecuteReaderAsync(ct);
        return await reader.ReadAsync(ct) ? BillingRepository.ReadRules(reader) : null;
    }

    public async Task<BillingRules?> SaveAsync(Guid tenantId, Guid actorId, BillingRules rules, CancellationToken ct)
    {
        if (!rules.Valid) throw new ArgumentException("Invalid bill rules.");
        if (await GetAsync(tenantId, ct) is not { } current) return null;
        if (!current.Configured || (rules.DuesEnabled is not null && current.DuesEnabled is null))
            throw new InvalidOperationException("Bill rules are not set up in this database.");
        var dues = rules.DuesEnabled is not null;
        await using var connection = new NpgsqlConnection(_connectionString);
        await connection.OpenAsync(ct);
        await using var tx = await connection.BeginNamedTransactionAsync(ct);
        await using var cmd = new NpgsqlCommand(
            "UPDATE public.tenants SET bill_round_to_rupee=@round, cashier_discount_limit_bps=@bps, " +
            "cashier_discount_cap_minor=@cap, bill_rules_updated_by=@actor, updated_at=now()" +
            (dues ? ", bill_dues_enabled=@dues" : "") + " WHERE id=@tenant", connection, tx);
        cmd.Parameters.AddWithValue("tenant", tenantId);
        cmd.Parameters.AddWithValue("actor", actorId);
        cmd.Parameters.AddWithValue("round", rules.RoundToRupee);
        cmd.Parameters.AddWithValue("bps", rules.CashierDiscountLimitBps);
        cmd.Parameters.AddWithValue("cap", (object?)rules.CashierDiscountCapMinor ?? DBNull.Value);
        if (dues) cmd.Parameters.AddWithValue("dues", rules.DuesEnabled!.Value);
        if (await cmd.ExecuteNonQueryAsync(ct) != 1) return null;
        await tx.CommitAsync(ct);
        return await GetAsync(tenantId, ct);
    }
}
