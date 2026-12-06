using HospitalityOS.Application.Migrations;
using Microsoft.Extensions.Logging;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed class NpgsqlDatabaseMigrator
{
    private readonly string _connectionString;
    private readonly ILogger _logger;

    public NpgsqlDatabaseMigrator(string connectionString, ILogger logger)
    {
        _connectionString = connectionString;
        _logger = logger;
    }

    public async Task ApplyAsync(string migrationsDirectory, string? baselineVersion, CancellationToken cancellationToken = default)
    {
        var migrations = MigrationPlan.Load(migrationsDirectory);

        await using var connection = new NpgsqlConnection(_connectionString);
        await connection.OpenAsync(cancellationToken);

        await using (var createJournal = new NpgsqlCommand(
            """
            CREATE TABLE IF NOT EXISTS public.app_schema_migrations (
                version text PRIMARY KEY,
                name text NOT NULL,
                applied_at timestamptz NOT NULL DEFAULT now()
            );
            """,
            connection))
        {
            await createJournal.ExecuteNonQueryAsync(cancellationToken);
        }

        var applied = new Dictionary<string, string>(StringComparer.Ordinal);
        await using (var readJournal = new NpgsqlCommand(
            "SELECT version, name FROM public.app_schema_migrations;",
            connection))
        await using (var reader = await readJournal.ExecuteReaderAsync(cancellationToken))
        {
            while (await reader.ReadAsync(cancellationToken))
            {
                applied.Add(reader.GetString(0), reader.GetString(1));
            }
        }

        var schemaExists = false;
        await using (var schemaCheck = new NpgsqlCommand(
            "SELECT to_regclass('public.tenants') IS NOT NULL;",
            connection))
        {
            schemaExists = (bool)(await schemaCheck.ExecuteScalarAsync(cancellationToken) ?? false);
        }

        MigrationPlan.ValidateJournal(migrations, applied);
        var plan = MigrationPlan.Create(migrations, applied.Keys.ToHashSet(StringComparer.Ordinal), schemaExists, baselineVersion);
        foreach (var migration in plan.Baseline)
        {
            await RecordAsync(connection, migration, cancellationToken);
            _logger.LogInformation("Recorded existing migration {Version} {Name}", migration.Version, migration.Name);
        }

        foreach (var migration in plan.Apply)
        {
            await using var transaction = await connection.BeginTransactionAsync(cancellationToken);
            await using (var command = new NpgsqlCommand(migration.Sql, connection, transaction))
            {
                await command.ExecuteNonQueryAsync(cancellationToken);
            }

            await RecordAsync(connection, migration, cancellationToken, transaction);
            await transaction.CommitAsync(cancellationToken);
            _logger.LogInformation("Applied migration {Version} {Name}", migration.Version, migration.Name);
        }
    }

    private static async Task RecordAsync(
        NpgsqlConnection connection,
        SqlMigration migration,
        CancellationToken cancellationToken,
        NpgsqlTransaction? transaction = null)
    {
        await using var insert = new NpgsqlCommand(
            """
            INSERT INTO public.app_schema_migrations (version, name)
            VALUES (@version, @name);
            """,
            connection,
            transaction);
        insert.Parameters.AddWithValue("version", migration.Version);
        insert.Parameters.AddWithValue("name", migration.Name);
        await insert.ExecuteNonQueryAsync(cancellationToken);
    }
}
