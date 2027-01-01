using HospitalityOS.Application.Abstractions.Audit;
using Microsoft.Extensions.Logging;
using Npgsql;
using NpgsqlTypes;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed class AuditSeals(IDbConnectionFactory db, ISealCopies copies, ILogger<AuditSeals> logger) : IAuditSeals
{
    private const int MaxProblems = 50;
    // A check reads the whole log, which takes longer than the usual 30 seconds after some years.
    private const int CheckSeconds = 300;

    public async Task SealAsync(CancellationToken ct = default)
    {
        await using var connection = await db.OpenConnectionAsync(ct);
        await using var command = new NpgsqlCommand("SELECT hospitality_private.seal_audit_log()", connection) { CommandTimeout = CheckSeconds };
        try
        {
            await command.ExecuteNonQueryAsync(ct);
        }
        catch (PostgresException error) when (error.SqlState is PostgresErrorCodes.UndefinedFunction or PostgresErrorCodes.InvalidSchemaName)
        {
            // The app can go live before the seals' database script has been run.
        }
    }

    public async Task CopyTodayAsync(CancellationToken ct = default)
    {
        var today = DateOnly.FromDateTime(DateTime.UtcNow.AddMinutes(330));
        if (!copies.IsOn || await copies.HasAsync(today, ct)) return;
        var seals = new List<SealMark>();
        await using (var connection = await db.OpenConnectionAsync(ct))
        await using (var command = new NpgsqlCommand("""
            SELECT DISTINCT ON (chain) chain, number, encode(hash, 'hex') FROM hospitality_private.audit_seal ORDER BY chain, number DESC
            """, connection))
        {
            try
            {
                await using var reader = await command.ExecuteReaderAsync(ct);
                while (await reader.ReadAsync(ct)) seals.Add(new SealMark(reader.GetGuid(0), reader.GetInt64(1), reader.GetString(2)));
            }
            catch (PostgresException error) when (error.SqlState is PostgresErrorCodes.UndefinedTable)
            {
                return;
            }
        }
        // An empty copy would use up the day and prove nothing.
        if (seals.Count > 0) await copies.SaveAsync(today, seals, ct);
    }

    public async Task<AuditCheck> CheckAsync(AuditScope scope, Guid? tenantId, Guid actorId, CancellationToken ct = default)
    {
        var chain = scope.TenantId ?? tenantId;
        IReadOnlyDictionary<DateOnly, IReadOnlyList<SealMark>>? kept = null;
        if (copies.IsOn)
        {
            try
            {
                kept = await copies.ReadAsync(ct);
            }
            catch (Exception error) when (!ct.IsCancellationRequested)
            {
                logger.LogWarning(error, "The copies of the activity log's seals could not be read.");
            }
        }
        var marks = (kept ?? new Dictionary<DateOnly, IReadOnlyList<SealMark>>()).Values.SelectMany(day => day)
            .Where(mark => chain is null || mark.Chain == chain).Distinct().ToArray();

        await using var connection = await db.OpenConnectionAsync(ct);
        await using (var seal = new NpgsqlCommand("SELECT hospitality_private.seal_audit_log(true)", connection) { CommandTimeout = CheckSeconds })
            await seal.ExecuteNonQueryAsync(ct);

        await using var command = new NpgsqlCommand("""
            WITH problems AS MATERIALIZED (
                SELECT c.problem, c.chain, c.seal, c.entry FROM hospitality_private.check_audit_log(@chain) c
                UNION ALL
                SELECT DISTINCT 'copy_differs', k.chain, k.number, NULL::bigint
                FROM unnest(@chains, @numbers, @hashes) AS k(chain, number, hash)
                WHERE NOT EXISTS (SELECT FROM hospitality_private.audit_seal s
                    WHERE s.chain = k.chain AND s.number = k.number AND encode(s.hash, 'hex') = k.hash))
            SELECT p.problem, p.entry, p.seal, s.sealed_at, e.action, t.name, count(*) OVER (), totals.entries, totals.seals
            FROM (SELECT COALESCE(sum(a.entries), 0)::bigint AS entries, count(*) AS seals FROM hospitality_private.audit_seal a
                WHERE @chain IS NULL OR a.chain = @chain) totals
            LEFT JOIN problems p ON true
            LEFT JOIN hospitality_private.audit_seal s ON s.chain = p.chain AND s.number = p.seal
            LEFT JOIN hospitality_private.audit_event e ON e.id = p.entry
            LEFT JOIN public.tenants t ON t.id = p.chain
            ORDER BY p.entry IS NULL, p.entry, p.chain, p.seal LIMIT @limit
            """, connection) { CommandTimeout = CheckSeconds };
        command.Parameters.AddWithValue("chain", NpgsqlDbType.Uuid, (object?)chain ?? DBNull.Value);
        command.Parameters.AddWithValue("chains", marks.Select(mark => mark.Chain).ToArray());
        command.Parameters.AddWithValue("numbers", marks.Select(mark => mark.Number).ToArray());
        command.Parameters.AddWithValue("hashes", marks.Select(mark => mark.Hash).ToArray());
        command.Parameters.AddWithValue("limit", MaxProblems);
        var problems = new List<AuditProblem>();
        long entries = 0, seals = 0;
        var count = 0;
        await using (var reader = await command.ExecuteReaderAsync(ct))
        {
            while (await reader.ReadAsync(ct))
            {
                (entries, seals) = (reader.GetInt64(7), reader.GetInt64(8));
                // One row with no problem in it still brings the totals.
                if (reader.IsDBNull(0)) continue;
                count = (int)reader.GetInt64(6);
                problems.Add(new AuditProblem(reader.GetString(0), reader.IsDBNull(1) ? null : reader.GetInt64(1), reader.GetInt64(2),
                    reader.IsDBNull(3) ? null : reader.GetFieldValue<DateTimeOffset>(3), reader.IsDBNull(4) ? null : reader.GetString(4),
                    reader.IsDBNull(5) ? null : reader.GetString(5)));
            }
        }

        await using var record = new NpgsqlCommand("""
            SELECT hospitality_private.write_audit('log', @action, @chain, NULL, @kind, @actor,
                p_details => jsonb_build_object('entriesChecked', @entries, 'problems', @problems))
            """, connection);
        record.Parameters.AddWithValue("action", count == 0 ? "log.checked" : "log.check_failed");
        record.Parameters.AddWithValue("chain", NpgsqlDbType.Uuid, (object?)chain ?? DBNull.Value);
        record.Parameters.AddWithValue("kind", scope.TenantId is null ? "platform" : "member");
        record.Parameters.AddWithValue("actor", actorId);
        record.Parameters.AddWithValue("entries", entries);
        record.Parameters.AddWithValue("problems", count);
        await record.ExecuteNonQueryAsync(ct);
        return new AuditCheck(DateTimeOffset.UtcNow, entries, seals, count, problems, copies.IsOn, kept is not null,
            kept is { Count: > 0 } ? kept.Keys.Max() : null);
    }
}
