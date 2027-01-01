using Npgsql;
namespace HospitalityOS.Infrastructure.Persistence;
internal static class CatalogTransactionLock
{
    internal static async Task Acquire(NpgsqlConnection connection,NpgsqlTransaction tx,Guid tenant,CancellationToken ct)
    {
        await using var cmd=new NpgsqlCommand("SELECT pg_advisory_xact_lock(hashtextextended('hos:catalog:' || @tenant::text,0))",connection,tx);
        cmd.Parameters.AddWithValue("tenant",tenant);
        await cmd.ExecuteNonQueryAsync(ct);
    }

    /// <summary>
    /// Takes the catalog lock and then the outlet writer lock (the same order as calling <see cref="Acquire"/> and
    /// <see cref="LiveDiningRepository.LockOutlet"/>), in one round trip.
    /// </summary>
    internal static async Task AcquireWithOutlet(NpgsqlConnection connection,NpgsqlTransaction tx,Guid tenant,Guid outlet,CancellationToken ct)
    {
        await using var batch=new NpgsqlBatch(connection,tx);
        var catalog=new NpgsqlBatchCommand("SELECT pg_advisory_xact_lock(hashtextextended('hos:catalog:' || @tenant::text,0))");
        catalog.Parameters.AddWithValue("tenant",tenant);
        var writer=new NpgsqlBatchCommand("SELECT pg_advisory_xact_lock(hashtextextended(@outlet::text, 0))");
        writer.Parameters.AddWithValue("outlet",outlet);
        batch.BatchCommands.Add(catalog);
        batch.BatchCommands.Add(writer);
        await batch.ExecuteNonQueryAsync(ct);
    }
}
