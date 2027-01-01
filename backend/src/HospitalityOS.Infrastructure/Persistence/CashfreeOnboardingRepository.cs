using HospitalityOS.Application.Billing;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed class CashfreeOnboardingRepository(IDbConnectionFactory dbConnectionFactory) : ICashfreeOnboardingRepository
{
    public async Task<CashfreeMerchantRecord> LinkAsync(Guid tenantId, Guid actorId, string merchantId,
        string? previousMerchantId, CancellationToken ct)
    {
        await using var conn = await dbConnectionFactory.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginNamedTransactionAsync(ct);
        await CashfreeLinkGuard.CheckAsync(tx, tenantId, merchantId, false, ct);
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO public.cashfree_partner_merchants AS m
              (id,tenant_id,environment,merchant_id,onboarding_status,raw_status,last_synced_at,created_by)
            VALUES (@id,@tenant,'sandbox',@merchant,'active','ACTIVE',now(),@actor)
            ON CONFLICT (tenant_id,environment) DO UPDATE SET
              merchant_id=excluded.merchant_id,onboarding_status='active',raw_status='ACTIVE',
              created_by=@actor,lease_until=NULL,last_synced_at=now(),updated_at=now()
            WHERE m.onboarding_status <> 'creating' AND (m.merchant_id=@merchant OR
              (m.merchant_id=@previous AND m.onboarding_status IN ('pending_kyc','under_review','rejected','unknown')))
            RETURNING id, tenant_id, environment, merchant_id, onboarding_status, raw_status, last_synced_at
            """, conn, tx);
        cmd.Parameters.AddWithValue("id", Guid.NewGuid());
        cmd.Parameters.AddWithValue("tenant", tenantId);
        cmd.Parameters.AddWithValue("actor", actorId);
        cmd.Parameters.AddWithValue("merchant", merchantId);
        cmd.Parameters.AddWithValue("previous", NpgsqlTypes.NpgsqlDbType.Text, (object?)previousMerchantId ?? DBNull.Value);
        CashfreeMerchantRecord linked;
        try
        {
            await using var reader = await cmd.ExecuteReaderAsync(ct);
            if (!await reader.ReadAsync(ct)) throw CashfreeLinkGuard.Conflict();
            linked = ReadRecord(reader);
        }
        catch (PostgresException ex) when (ex.SqlState == PostgresErrorCodes.UniqueViolation)
        {
            throw CashfreeLinkGuard.Conflict();
        }
        await tx.CommitAsync(ct);
        return linked;
    }

    public async Task<CashfreeMerchantRecord?> GetAsync(Guid tenantId, string environment, CancellationToken ct)
    {
        await using var conn = await dbConnectionFactory.OpenConnectionAsync(ct);
        await using var cmd = new NpgsqlCommand("""
            SELECT id, tenant_id, environment, merchant_id, onboarding_status, raw_status, last_synced_at
            FROM public.cashfree_partner_merchants
            WHERE tenant_id = @tenantId AND environment = @environment
            """, conn);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.AddWithValue("environment", environment);

        await using var reader = await cmd.ExecuteReaderAsync(ct);
        return await reader.ReadAsync(ct) ? ReadRecord(reader) : null;
    }

    public async Task<CashfreeMerchantRecord?> AcquireCreationLeaseAsync(
        Guid tenantId,
        string environment,
        string deterministicMerchantId,
        Guid actorId,
        CancellationToken ct)
    {
        await using var conn = await dbConnectionFactory.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginNamedTransactionAsync(ct);
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO public.cashfree_partner_merchants (
                id, tenant_id, environment, merchant_id, onboarding_status, lease_until, created_by
            )
            VALUES (
                @id, @tenantId, @environment, @merchantId, @creating, now() + interval '30 seconds', @actorId
            )
            ON CONFLICT (tenant_id, environment) DO UPDATE
                SET lease_until = now() + interval '30 seconds',
                    updated_at = now()
                WHERE public.cashfree_partner_merchants.onboarding_status = @creating
                  AND (public.cashfree_partner_merchants.lease_until IS NULL
                       OR public.cashfree_partner_merchants.lease_until < now())
            RETURNING id, tenant_id, environment, merchant_id, onboarding_status, raw_status, last_synced_at;
            """, conn, tx);
        cmd.Parameters.AddWithValue("id", Guid.NewGuid());
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.AddWithValue("environment", environment);
        cmd.Parameters.AddWithValue("merchantId", deterministicMerchantId);
        cmd.Parameters.AddWithValue("creating", CashfreeOnboardingStatuses.Creating);
        cmd.Parameters.AddWithValue("actorId", actorId);

        await using (var reader = await cmd.ExecuteReaderAsync(ct))
        {
            if (await reader.ReadAsync(ct))
            {
                var leased = ReadRecord(reader);
                await reader.DisposeAsync();
                await tx.CommitAsync(ct);
                return leased;
            }
        }

        // Row already existed and either is already past 'creating' or another worker holds an active lease.
        var existing = await GetAsync(tenantId, environment, ct);
        return existing is not null && existing.OnboardingStatus != CashfreeOnboardingStatuses.Creating
            ? existing
            : null;
    }

    public async Task ReleaseCreationLeaseAsync(Guid tenantId, string environment, CancellationToken ct)
    {
        await using var conn = await dbConnectionFactory.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginNamedTransactionAsync(ct);
        await using var cmd = new NpgsqlCommand("""
            DELETE FROM public.cashfree_partner_merchants
            WHERE tenant_id = @tenantId
              AND environment = @environment
              AND onboarding_status = @creating;
            """, conn, tx);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.AddWithValue("environment", environment);
        cmd.Parameters.AddWithValue("creating", CashfreeOnboardingStatuses.Creating);
        await cmd.ExecuteNonQueryAsync(ct);
        await tx.CommitAsync(ct);
    }

    public async Task<CashfreeMerchantRecord> SaveSyncedStatusAsync(
        Guid tenantId,
        string environment,
        string merchantId,
        string onboardingStatus,
        string? rawStatus,
        CancellationToken ct)
    {
        await using var conn = await dbConnectionFactory.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginNamedTransactionAsync(ct);
        await using var cmd = new NpgsqlCommand("""
            UPDATE public.cashfree_partner_merchants
            SET merchant_id = @merchantId,
                onboarding_status = @status,
                raw_status = @rawStatus,
                lease_until = NULL,
                last_synced_at = now(),
                updated_at = now()
            WHERE tenant_id = @tenantId AND environment = @environment
              AND (merchant_id = @merchantId OR onboarding_status = 'creating')
            RETURNING id, tenant_id, environment, merchant_id, onboarding_status, raw_status, last_synced_at;
            """, conn, tx);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.AddWithValue("environment", environment);
        cmd.Parameters.AddWithValue("merchantId", merchantId);
        cmd.Parameters.AddWithValue("status", onboardingStatus);
        cmd.Parameters.AddWithValue("rawStatus", (object?)rawStatus ?? DBNull.Value);

        await using var reader = await cmd.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct))
        {
            throw CashfreeLinkGuard.Conflict();
        }
        var synced = ReadRecord(reader);
        await reader.DisposeAsync();
        await tx.CommitAsync(ct);
        return synced;
    }

    private static CashfreeMerchantRecord ReadRecord(NpgsqlDataReader reader) =>
        new(
            reader.GetGuid(0),
            reader.GetGuid(1),
            reader.GetString(2),
            reader.GetString(3),
            reader.GetString(4),
            reader.IsDBNull(5) ? null : reader.GetString(5),
            reader.IsDBNull(6) ? null : reader.GetFieldValue<DateTimeOffset>(6));
}
