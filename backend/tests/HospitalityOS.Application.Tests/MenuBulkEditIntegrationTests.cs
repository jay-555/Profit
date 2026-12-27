using HospitalityOS.Application.DTOs.Menu;
using HospitalityOS.Application.Services;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

/// <summary>Bulk edit and variant renames against a disposable database.</summary>
public sealed class MenuBulkEditIntegrationTests
{
    [OrderDisposableFact]
    public async Task ManyDishesChangeTogetherAndAPriceRiseAppliesOnlyOnce()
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
        await Sql("INSERT INTO public.tenants(id,name,slug) VALUES(@t,'Bulk edit fixture',@s)", ("t", tenant), ("s", tenant.ToString()));
        await using var factory = new NpgsqlDbConnectionFactory(new ConfigurationBuilder().AddInMemoryCollection(
            new Dictionary<string, string?> { ["ConnectionStrings:DefaultConnection"] = AppLogin.For(connection) }).Build());
        var service = new MenuService(new MenuRepository(factory));
        var outlet = (await service.CreateOutletAsync(tenant, new("Airport"))).Data!;
        var grill = (await service.CreateKitchenStationAsync(tenant, new("Grill"))).Data!;
        var starters = (await service.CreateCategoryAsync(tenant, new("Starters"))).Data!;
        var mains = (await service.CreateCategoryAsync(tenant, new("Mains"))).Data!;
        Task<MenuResult<MenuItemDto>> Add(string name, decimal price, params UpsertMenuItemVariantRequest[] variants) =>
            service.CreateMenuItemAsync(tenant, new(starters.Id, null, name, null, null, null, "veg", false, true, price, 0, 15, "food", variants));
        var tikka = (await Add("Tikka", 100, new("Half", 60), new("Full", 101, SortOrder: 1))).Data!;
        var dal = (await Add("Dal", 80)).Data!;
        async Task<BulkEditDishesRequest> Edit()
        {
            var menu = await service.GetMenuItemsAsync(tenant);
            return new(menu.Select(dish => new BulkEditDish(dish.Id, dish.UpdatedAt)).ToArray());
        }
        async Task<MenuItemDto> Read(Guid id) => (await service.GetMenuItemsAsync(tenant, outletId: outlet.Id)).Single(dish => dish.Id == id);

        // The same rise sent twice at the same moment is applied once.
        var rise = await Edit() with { CategoryId = mains.Id, StationId = grill.Id, PriceChange = new("percent", 10, 1) };
        var results = await Task.WhenAll(
            service.BulkEditDishesAsync(tenant, rise, null), service.BulkEditDishesAsync(tenant, rise, null));
        Assert.Single(results, result => result.Data?.SavedCount == 2);
        tikka = await Read(tikka.Id);
        Assert.Equal((mains.Id, grill.Id, 110m), (tikka.CategoryId, tikka.StationId!.Value, tikka.BasePrice));
        Assert.Equal([66m, 111m], tikka.Variants.Select(variant => variant.Price));
        Assert.Equal(88m, (await Read(dal.Id)).BasePrice);

        // 86 at one outlet leaves the master alone, and each dish gets one entry in its history.
        await service.UpsertOutletMenuItemAsync(tenant, outlet.Id, dal.Id, new(PriceOverride: 95), null);
        var soldOut = await Edit() with { IsAvailable = false, OutletId = outlet.Id, Reason = "Gas out" };
        Assert.Equal(2, (await service.BulkEditDishesAsync(tenant, soldOut, null)).Data!.SavedCount);
        await service.BulkEditDishesAsync(tenant, soldOut, null);
        dal = await Read(dal.Id);
        Assert.Equal((true, false, 95m), (dal.IsAvailable, dal.EffectiveAvailable, dal.EffectivePrice));
        Assert.Equal("Gas out", Assert.Single((await service.GetAvailabilityLogsAsync(tenant, dal.Id)).Data!).Reason);
        Assert.Equal(2, (await service.BulkEditDishesAsync(tenant, soldOut with { IsAvailable = true }, null)).Data!.SavedCount);
        Assert.True((await Read(tikka.Id)).EffectiveAvailable);

        // 86 for all outlets.
        Assert.Equal(2, (await service.BulkEditDishesAsync(tenant, await Edit() with { IsAvailable = false }, null)).Data!.SavedCount);
        Assert.False((await Read(tikka.Id)).IsAvailable);

        // Two variants trade names in one save.
        tikka = (await service.GetMenuItemByIdAsync(tenant, tikka.Id)).Data!;
        var (half, full) = (tikka.Variants[0], tikka.Variants[1]);
        var swapped = await service.UpdateMenuItemAsync(tenant, tikka.Id, new(mains.Id, grill.Id, "Tikka", null, null, null, "veg", false, true, 110, 0, 15, "food",
            [new(full.Name, 66, Id: half.Id), new(half.Name, 111, SortOrder: 1, Id: full.Id)], ExpectedUpdatedAt: tikka.UpdatedAt));
        Assert.Equal([(half.Id, "Full"), (full.Id, "Half")], swapped.Data!.Variants.Select(variant => (variant.Id, variant.Name)));

        // A restored dish can be sold again straight away.
        await service.SetMenuItemArchivedAsync(tenant, tikka.Id, true);
        Assert.True((await service.SetMenuItemArchivedAsync(tenant, tikka.Id, false)).Data!.IsAvailable);
    }
}
