using HospitalityOS.Application.DTOs.Menu;
using HospitalityOS.Application.Services;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

/// <summary>Bulk add against a disposable database: a whole menu is saved together, and only once.</summary>
public sealed class MenuBulkAddIntegrationTests
{
    [OrderDisposableFact]
    public async Task AWholeMenuIsSavedTogetherAndOnlyOnce()
    {
        var connection = Environment.GetEnvironmentVariable("HOS_ORDER_TEST_CONNECTION")
            ?? throw new InvalidOperationException("Set disposable test connection.");
        await using var db = new NpgsqlConnection(connection);
        await db.OpenAsync();
        async Task<object?> Sql(string sql, params (string, object)[] args)
        {
            await using var cmd = new NpgsqlCommand(sql, db);
            foreach (var (name, value) in args) cmd.Parameters.AddWithValue(name, value);
            return await cmd.ExecuteScalarAsync();
        }
        Assert.Equal("YES", await Sql("SELECT current_setting('hospitalityos.disposable',true)"));
        var tenant = Guid.NewGuid();
        await Sql("INSERT INTO public.tenants(id,name,slug) VALUES(@t,'Bulk add fixture',@s)", ("t", tenant), ("s", tenant.ToString()));
        var station = (Guid)(await Sql("INSERT INTO public.kitchen_stations(tenant_id,name) VALUES(@t,'Kitchen') RETURNING id", ("t", tenant)))!;
        await using var factory = new NpgsqlDbConnectionFactory(new ConfigurationBuilder().AddInMemoryCollection(
            new Dictionary<string, string?> { ["ConnectionStrings:DefaultConnection"] = AppLogin.For(connection) }).Build());
        var service = new MenuService(new MenuRepository(factory));

        var rows = Enumerable.Range(0, 300).Select(i => new BulkAddDish(i + 2, $"Section {i % 10}",
            new UpsertMenuItemRequest(Guid.Empty, station, $"Dish {i}", $"D{i}", null, null, "veg", false, true, 100, 40, 15, "food",
                [new("Half", 60, SortOrder: 0), new("Full", 100, SortOrder: 1)],
                [new("Extras", 0, 2, 0, [new("Butter", 10), new("Cheese", 20.5m)])]))).ToArray();

        // Two people send the same list at the same moment: one saves it, the other is told that nothing was saved.
        var results = await Task.WhenAll(
            service.BulkAddDishesAsync(tenant, new(rows)), service.BulkAddDishesAsync(tenant, new(rows)));
        Assert.Single(results, r => r.Data?.SavedCount == 300);
        Assert.Single(results, r => r.StatusCode == 409 || r.Data?.Problems.Count == 300);

        var menu = await service.GetMenuItemsAsync(tenant);
        Assert.Equal(300, menu.Count);
        Assert.Equal(10, (await service.GetCategoriesAsync(tenant)).Count);
        var dish = menu.Single(x => x.Name == "Dish 7");
        Assert.Equal(("Section 7", station, "D7"), (dish.CategoryName, dish.StationId!.Value, dish.ShortCode));
        Assert.Equal([("Half", 60m), ("Full", 100m)], dish.Variants.Select(v => (v.Name, v.Price)));
        Assert.Equal([("Butter", 10m), ("Cheese", 20.5m)], Assert.Single(dish.ModifierGroups).Options.Select(o => (o.Name, o.Price)));
    }
}
