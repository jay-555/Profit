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
}
