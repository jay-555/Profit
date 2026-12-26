using HospitalityOS.Application.Migrations;
using Xunit;

namespace HospitalityOS.Application.Tests;

public class MigrationPlanTests
{
    private static readonly SqlMigration Foundation = new("20261203000001", "multi_tenant_foundation", "select 1;");
    private static readonly SqlMigration Platform = new("20261204000001", "platform_admins", "select 1;");
    private static readonly SqlMigration Setup = new("20261205000001", "restaurant_setup", "select 1;");

    [Fact]
    public void A_new_database_runs_every_migration()
    {
        var plan = MigrationPlan.Create(
            [Foundation, Platform, Setup],
            new HashSet<string>(),
            schemaExists: false,
            baselineVersion: "20261204000001");

        Assert.Empty(plan.Baseline);
        Assert.Equal([Foundation.Version, Platform.Version, Setup.Version], plan.Apply.Select(m => m.Version));
    }

    [Fact]
    public void An_existing_database_records_the_baseline_and_runs_only_newer_files()
    {
        var plan = MigrationPlan.Create(
            [Foundation, Platform, Setup],
            new HashSet<string>(),
            schemaExists: true,
            baselineVersion: "20261204000001");

        Assert.Equal([Foundation.Version, Platform.Version], plan.Baseline.Select(m => m.Version));
        Assert.Equal([Setup.Version], plan.Apply.Select(m => m.Version));
    }

    [Fact]
    public void A_recorded_migration_is_not_run_again()
    {
        var plan = MigrationPlan.Create(
            [Foundation, Platform, Setup],
            new HashSet<string> { Foundation.Version, Platform.Version, Setup.Version },
            schemaExists: true,
            baselineVersion: "20261204000001");

        Assert.Empty(plan.Baseline);
        Assert.Empty(plan.Apply);
    }

    [Fact]
    public void Duplicate_versions_are_rejected_even_when_already_applied()
    {
        var duplicate = Foundation with { Name = "other" };
        var error = Assert.Throws<InvalidOperationException>(() =>
            MigrationPlan.Create([Foundation, duplicate], new HashSet<string> { Foundation.Version }, true, null));
        Assert.Contains(Foundation.Version, error.Message);
    }

    [Fact]
    public void Load_rejects_duplicate_files()
    {
        var root = Path.Combine(Path.GetTempPath(), "hos-duplicate-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            File.WriteAllText(Path.Combine(root, "20261205000003_menu.sql"), "select 1;");
            File.WriteAllText(Path.Combine(root, "20261205000003_dining.sql"), "select 1;");
            Assert.Throws<InvalidOperationException>(() => MigrationPlan.Load(root));
        }
        finally { Directory.Delete(root, recursive: true); }
    }

    [Fact]
    public void Journal_rejects_a_different_name_for_a_known_version()
    {
        var journal = new Dictionary<string, string> { [Foundation.Version] = "other" };
        Assert.Throws<InvalidOperationException>(() => MigrationPlan.ValidateJournal([Foundation], journal));
    }

    [Fact]
    public void Hosted_journal_skips_corrected_versions_and_preserves_untracked_v1()
    {
        var menu = new SqlMigration("20261205000003", "menu_management_v1", "select 1;");
        var dining = new SqlMigration("20261205000004", "dining_tables", "select 1;");
        var journal = new Dictionary<string, string>
        {
            [menu.Version] = menu.Name,
            [dining.Version] = dining.Name,
            ["20261207000001"] = "order_management_v1"
        };
        MigrationPlan.ValidateJournal([menu, dining], journal);
        var plan = MigrationPlan.Create([menu, dining], journal.Keys.ToHashSet(), true, null);
        Assert.Empty(plan.Apply);
        Assert.Empty(plan.Baseline);
    }

    [Fact]
    public void Parse_rejects_a_file_that_does_not_start_with_a_version()
    {
        var error = Assert.Throws<InvalidOperationException>(() =>
            MigrationPlan.Parse("notes.sql", "select 1;"));

        Assert.Contains("notes.sql", error.Message);
    }

    [Fact]
    public void FindMigrationsDirectory_walks_up_to_the_supabase_folder()
    {
        var root = Path.Combine(Path.GetTempPath(), "hos-migrations-" + Guid.NewGuid().ToString("N"));
        var nested = Path.Combine(root, "backend", "src", "HospitalityOS.Api");
        Directory.CreateDirectory(Path.Combine(root, "supabase", "migrations"));
        Directory.CreateDirectory(nested);

        try
        {
            var found = MigrationPlan.FindMigrationsDirectory(nested);
            Assert.Equal(Path.Combine(root, "supabase", "migrations"), found);
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }
}
