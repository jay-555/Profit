using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

/// <summary>Table QR codes on a disposable database: created once, replaced, scoped, and removed with the table.</summary>
public sealed class TableQrIntegrationTests
{
    [OrderDisposableFact]
    public async Task TableCodesAreCreatedOnceReplacedAndScopedToTheOutlet()
    {
        var connection = Environment.GetEnvironmentVariable("HOS_ORDER_TEST_CONNECTION")
            ?? throw new InvalidOperationException("Set disposable test connection.");
        var tenant = Guid.Parse(Environment.GetEnvironmentVariable("HOS_ORDER_TEST_TENANT")!);
        var owner = Guid.Parse(Environment.GetEnvironmentVariable("HOS_ORDER_TEST_OWNER")!);
        var repository = new TableQrRepository(new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["ConnectionStrings:DefaultConnection"] = AppLogin.For(connection)
        }).Build());
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(60));
        var ct = timeout.Token;
        await using var db = new NpgsqlConnection(connection);
        await db.OpenAsync(ct);

        async Task<object?> Sql(string sql, params (string, object)[] args)
        {
            await using var cmd = new NpgsqlCommand(sql, db);
            foreach (var (name, value) in args) cmd.Parameters.AddWithValue(name, value);
            return await cmd.ExecuteScalarAsync(ct);
        }

        Assert.Equal("YES", await Sql("SELECT current_setting('hospitalityos.disposable',true)"));
        Guid outlet = Guid.NewGuid(), other = Guid.NewGuid(), area = Guid.NewGuid(), otherArea = Guid.NewGuid();
        Guid first = Guid.NewGuid(), second = Guid.NewGuid(), elsewhere = Guid.NewGuid();
        try
        {
            await Sql("INSERT INTO public.outlets(id,tenant_id,name) VALUES(@a,@t,'QR fixture'),(@b,@t,'QR other')", ("a", outlet), ("b", other), ("t", tenant));
            await Sql("INSERT INTO public.dining_areas(id,outlet_id,name) VALUES(@a,@o,'Hall'),(@b,@p,'Hall')", ("a", area), ("o", outlet), ("b", otherArea), ("p", other));
            await Sql("INSERT INTO public.dining_tables(id,outlet_id,area_id,label,seats) VALUES(@x,@o,@a,'1',4),(@y,@o,@a,'2',4),(@z,@p,@b,'1',4)",
                ("x", first), ("y", second), ("z", elsewhere), ("o", outlet), ("a", area), ("p", other), ("b", otherArea));

            var empty = await repository.GetAsync(tenant, outlet, ct);
            Assert.True(empty.Available);
            Assert.False(empty.Enabled);
            Assert.Empty(empty.Codes);

            // Two people opening the page together still leave one code per table.
            var together = await Task.WhenAll(
                repository.CreateMissingCodesAsync(tenant, outlet, owner, ct), repository.CreateMissingCodesAsync(tenant, outlet, owner, ct));
            Assert.All(together, result => Assert.Equal(TableQrWriteResult.Saved, result));
            var created = await repository.GetAsync(tenant, outlet, ct);
            Assert.Equal(new[] { first, second }.Order(), created.Codes.Select(code => code.TableId).Order());
            Assert.Equal(2, created.Codes.Select(code => code.Token).Distinct().Count());
            Assert.Empty((await repository.GetAsync(tenant, other, ct)).Codes);

            await repository.CreateMissingCodesAsync(tenant, outlet, owner, ct);
            Assert.Equal(created.Codes, (await repository.GetAsync(tenant, outlet, ct)).Codes);

            Assert.Equal(TableQrWriteResult.Saved, await repository.ReplaceCodeAsync(tenant, outlet, first, owner, ct));
            var replaced = await repository.GetAsync(tenant, outlet, ct);
            Assert.NotEqual(Token(created, first), Token(replaced, first));
            Assert.Equal(Token(created, second), Token(replaced, second));
            Assert.Equal(true, await Sql("SELECT replaced_at IS NOT NULL FROM public.dining_table_qr_codes WHERE token=@k", ("k", Token(created, first))));

            Assert.Equal(TableQrWriteResult.UnknownTable, await repository.ReplaceCodeAsync(tenant, outlet, elsewhere, owner, ct));
            Assert.Equal(TableQrWriteResult.OutletMissing, await repository.CreateMissingCodesAsync(Guid.NewGuid(), outlet, owner, ct));
            Assert.Empty((await repository.GetAsync(Guid.NewGuid(), outlet, ct)).Codes);

            Assert.Equal(TableQrWriteResult.Saved, await repository.SetEnabledAsync(tenant, outlet, owner, true, ct));
            Assert.True((await repository.GetAsync(tenant, outlet, ct)).Enabled);
            Assert.False((await repository.GetAsync(tenant, other, ct)).Enabled);
            Assert.Equal(TableQrWriteResult.Saved, await repository.SetEnabledAsync(tenant, outlet, owner, false, ct));
            var off = await repository.GetAsync(tenant, outlet, ct);
            Assert.False(off.Enabled);
            Assert.Equal(2, off.Codes.Count);

            await Sql("DELETE FROM public.dining_tables WHERE id=@x", ("x", first));
            Assert.Equal(second, Assert.Single((await repository.GetAsync(tenant, outlet, ct)).Codes).TableId);
        }
        finally
        {
            await using var cleanup = new NpgsqlCommand("DELETE FROM public.outlets WHERE id=ANY(@ids)", db);
            cleanup.Parameters.AddWithValue("ids", new[] { outlet, other });
            await cleanup.ExecuteNonQueryAsync(CancellationToken.None);
        }
    }

    private static string Token(TableQrSetup setup, Guid table) => setup.Codes.Single(code => code.TableId == table).Token;
}
