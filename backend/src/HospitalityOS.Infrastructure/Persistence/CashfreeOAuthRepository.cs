using HospitalityOS.Application.Billing;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed class CashfreeOAuthRepository(IDbConnectionFactory dbConnectionFactory) : ICashfreeOAuthRepository
{
    public async Task SaveStateNonceAsync(Guid nonce, Guid tenantId, Guid actorId, string mode, CancellationToken ct)
    {
        await using var conn = await dbConnectionFactory.OpenConnectionAsync(ct);
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO public.payment_oauth_state (nonce, tenant_id, actor, mode)
            VALUES (@nonce, @tenantId, @actorId, @mode);
            """, conn);
        cmd.Parameters.AddWithValue("nonce", nonce);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.AddWithValue("actorId", actorId);
        cmd.Parameters.AddWithValue("mode", mode);
        await cmd.ExecuteNonQueryAsync(ct);
    }

    public async Task<bool> ConsumeStateNonceAsync(Guid nonce, Guid tenantId, Guid actorId, string mode, CancellationToken ct)
    {
        await using var conn = await dbConnectionFactory.OpenConnectionAsync(ct);
        await using var cmd = new NpgsqlCommand("""
            DELETE FROM public.payment_oauth_state
            WHERE nonce = @nonce
              AND tenant_id = @tenantId
              AND actor = @actorId
              AND mode = @mode
              AND expires_at > now();
            """, conn);
        cmd.Parameters.AddWithValue("nonce", nonce);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.AddWithValue("actorId", actorId);
        cmd.Parameters.AddWithValue("mode", mode);
        return await cmd.ExecuteNonQueryAsync(ct) == 1;
    }

    public async Task<CashfreeOAuthConnectionRecord?> GetActiveAsync(Guid tenantId, string environment, CancellationToken ct)
    {
        await using var conn = await dbConnectionFactory.OpenConnectionAsync(ct);
        await using var cmd = new NpgsqlCommand("""
            SELECT id, tenant_id, environment, merchant_id, encrypted_grant, expires_at, active
            FROM public.cashfree_oauth_connections
            WHERE tenant_id = @tenantId AND environment = @environment AND active = true;
            """, conn);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.AddWithValue("environment", environment);

        await using var reader = await cmd.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct))
        {
            return null;
        }
        return new CashfreeOAuthConnectionRecord(
            reader.GetGuid(0),
            reader.GetGuid(1),
            reader.GetString(2),
            reader.GetString(3),
            reader.GetString(4),
            reader.GetFieldValue<DateTimeOffset>(5),
            reader.GetBoolean(6));
    }

    public async Task UpsertConnectionAsync(
        Guid tenantId,
        string environment,
        string merchantId,
        string encryptedGrant,
        DateTimeOffset expiresAt,
        Guid actorId,
        CancellationToken ct)
    {
        await using var conn = await dbConnectionFactory.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginNamedTransactionAsync(ct);
        await CashfreeLinkGuard.CheckAsync(tx, tenantId, merchantId, true, ct);
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO public.cashfree_oauth_connections (
                id, tenant_id, environment, merchant_id, encrypted_grant, expires_at, active, connected_by
            )
            VALUES (
                @id, @tenantId, @environment, @merchantId, @encryptedGrant, @expiresAt, true, @actorId
            )
            ON CONFLICT (tenant_id, environment) DO UPDATE
                SET merchant_id = excluded.merchant_id,
                    encrypted_grant = excluded.encrypted_grant,
                    expires_at = excluded.expires_at,
                    active = true,
                    connected_by = excluded.connected_by,
                    updated_at = now();
            """, conn, tx);
        cmd.Parameters.AddWithValue("id", Guid.NewGuid());
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.AddWithValue("environment", environment);
        cmd.Parameters.AddWithValue("merchantId", merchantId);
        cmd.Parameters.AddWithValue("encryptedGrant", encryptedGrant);
        cmd.Parameters.AddWithValue("expiresAt", expiresAt);
        cmd.Parameters.AddWithValue("actorId", actorId);
        await cmd.ExecuteNonQueryAsync(ct);
        await tx.CommitAsync(ct);
    }

    public async Task<bool> DisconnectAsync(Guid tenantId, string environment, CancellationToken ct)
    {
        await using var conn = await dbConnectionFactory.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginNamedTransactionAsync(ct);
        await using var cmd = new NpgsqlCommand("""
            UPDATE public.cashfree_oauth_connections
            SET active = false,
                encrypted_grant = '',
                updated_at = now()
            WHERE tenant_id = @tenantId AND environment = @environment AND active = true;
            """, conn, tx);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.AddWithValue("environment", environment);
        var disconnected = await cmd.ExecuteNonQueryAsync(ct) == 1;
        await tx.CommitAsync(ct);
        return disconnected;
    }
}
