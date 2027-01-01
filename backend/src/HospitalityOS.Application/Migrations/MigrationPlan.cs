namespace HospitalityOS.Application.Migrations;

public sealed record SqlMigration(string Version, string Name, string Sql);

public sealed record MigrationPlanResult(
    IReadOnlyList<SqlMigration> Baseline,
    IReadOnlyList<SqlMigration> Apply);

/// <summary>
/// Decides which SQL files to record as already present and which to execute.
/// </summary>
public static class MigrationPlan
{
    public static IReadOnlyList<SqlMigration> Load(string directory)
    {
        var migrations = Directory.GetFiles(directory, "*.sql")
            .Select(path => Parse(path, File.ReadAllText(path)))
            .OrderBy(migration => migration.Version, StringComparer.Ordinal)
            .ToArray();
        ValidateUniqueVersions(migrations);
        return migrations;
    }

    public static void ValidateUniqueVersions(IReadOnlyList<SqlMigration> migrations)
    {
        var duplicate = migrations.GroupBy(m => m.Version, StringComparer.Ordinal)
            .FirstOrDefault(group => group.Count() > 1);
        if (duplicate is not null)
            throw new InvalidOperationException($"Duplicate migration version {duplicate.Key}: {string.Join(", ", duplicate.Select(m => m.Name))}.");
    }

    public static void ValidateJournal(IReadOnlyList<SqlMigration> migrations, IReadOnlyDictionary<string, string> applied)
    {
        ValidateUniqueVersions(migrations);
        foreach (var migration in migrations)
        {
            if (applied.TryGetValue(migration.Version, out var name)
                && !string.Equals(name, migration.Name, StringComparison.Ordinal))
                throw new InvalidOperationException($"Migration journal conflict for {migration.Version}: recorded '{name}', file '{migration.Name}'.");
        }
    }

    public static SqlMigration Parse(string path, string sql)
    {
        var fileName = Path.GetFileNameWithoutExtension(path);
        var split = fileName.IndexOf('_');
        var version = split > 0 ? fileName[..split] : string.Empty;
        if (version.Length == 0 || version.Any(character => !char.IsDigit(character)))
        {
            throw new InvalidOperationException(
                $"Migration file '{Path.GetFileName(path)}' must start with a numeric version, for example 20261205000001_restaurant_setup.sql.");
        }

        return new SqlMigration(version, fileName[(split + 1)..], sql);
    }

    public static string? FindMigrationsDirectory(string startDirectory)
    {
        var directory = new DirectoryInfo(startDirectory);
        for (var depth = 0; depth < 8 && directory is not null; depth++)
        {
            var candidate = Path.Combine(directory.FullName, "supabase", "migrations");
            if (Directory.Exists(candidate))
            {
                return candidate;
            }

            directory = directory.Parent;
        }

        return null;
    }

    /// <summary>
    /// An empty journal on a database that already has tables records files up to
    /// <paramref name="baselineVersion"/> without running them, then executes newer files.
    /// A database without the core tables runs every file.
    /// </summary>
    public static MigrationPlanResult Create(
        IReadOnlyList<SqlMigration> all,
        IReadOnlySet<string> appliedVersions,
        bool schemaExists,
        string? baselineVersion)
    {
        ValidateUniqueVersions(all);
        var pending = all.Where(migration => !appliedVersions.Contains(migration.Version)).ToArray();
        if (appliedVersions.Count == 0
            && schemaExists
            && !string.IsNullOrWhiteSpace(baselineVersion))
        {
            return new MigrationPlanResult(
                pending.Where(migration => string.CompareOrdinal(migration.Version, baselineVersion) <= 0).ToArray(),
                pending.Where(migration => string.CompareOrdinal(migration.Version, baselineVersion) > 0).ToArray());
        }

        return new MigrationPlanResult(Array.Empty<SqlMigration>(), pending);
    }
}
