using HospitalityOS.Application.Billing;
using Microsoft.Extensions.Configuration;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

/// <summary>Reads and saves the owner's loyalty rules. Returns rules with Configured=false until customer_loyalty.sql is applied.</summary>
public sealed class LoyaltyRulesRepository(IConfiguration configuration) : ILoyaltyRulesRepository
{
    private readonly string _connectionString = configuration.GetConnectionString("DefaultConnection")
        ?? throw new InvalidOperationException("ConnectionStrings:DefaultConnection must be configured.");

    public async Task<LoyaltyRules?> GetAsync(Guid tenantId, CancellationToken ct)
    {
        await using var connection = new NpgsqlConnection(_connectionString);
        await connection.OpenAsync(ct);
        return await LoyaltyLedger.ReadRulesAsync(connection, null, tenantId, ct);
    }

    public async Task<LoyaltyRules?> SaveAsync(Guid tenantId, Guid actorId, LoyaltyRules rules, CancellationToken ct)
    {
        if (!rules.Valid) throw new ArgumentException("Invalid loyalty rules.");
        await using var connection = new NpgsqlConnection(_connectionString);
        await connection.OpenAsync(ct);
        if (await LoyaltyLedger.ReadRulesAsync(connection, null, tenantId, ct) is not { } current) return null;
        if (!current.Configured) throw new InvalidOperationException("Loyalty points are not set up in this database.");
        await using (var tx = await connection.BeginNamedTransactionAsync(ct))
        await using (var cmd = new NpgsqlCommand("""
            UPDATE public.tenants SET loyalty_enabled=@enabled, loyalty_spend_per_point_minor=@spend,
              loyalty_point_value_minor=@value, loyalty_min_redeem_points=@minimum, loyalty_max_redeem_bps=@share,
              loyalty_rules_updated_by=@actor, updated_at=now()
            WHERE id=@tenant
            """, connection, tx))
        {
            cmd.Parameters.AddWithValue("tenant", tenantId);
            cmd.Parameters.AddWithValue("actor", actorId);
            cmd.Parameters.AddWithValue("enabled", rules.Enabled);
            cmd.Parameters.AddWithValue("spend", rules.SpendPerPointMinor);
            cmd.Parameters.AddWithValue("value", rules.PointValueMinor);
            cmd.Parameters.AddWithValue("minimum", rules.MinRedeemPoints);
            cmd.Parameters.AddWithValue("share", rules.MaxRedeemBps);
            await cmd.ExecuteNonQueryAsync(ct);
            await tx.CommitAsync(ct);
        }
        return await LoyaltyLedger.ReadRulesAsync(connection, null, tenantId, ct);
    }
}
