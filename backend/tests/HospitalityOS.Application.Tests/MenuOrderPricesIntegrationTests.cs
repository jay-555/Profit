using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.DTOs.Menu;
using Xunit;

/// <summary>Takeaway and delivery prices, category kitchens, return times, lists that change dishes, and photos, from the menu to the bill.</summary>
public sealed partial class MenuExtrasIntegrationTests
{
    [OrderDisposableFact]
    public async Task TheMostSpecificTakeawayOrDeliveryPriceIsCharged()
    {
        await using var shop = await Shop.OpenAsync(outletPricing: true);
        var tikka = await shop.AddDishAsync("Tikka", 320, dish => dish with { OrderPrices = [new(null, "delivery", 350), new(null, "takeaway", 300)], PackingCharge = 10 });
        Assert.Equal([(null, "takeaway", 300m), (null, "delivery", 350m)], tikka.OrderPrices!.Select(price => (price.OutletId, price.OrderType, price.Price)));
        var takeaway = (await shop.Dining.OpenTakeawayAsync(shop.Tenant, shop.Outlet, shop.Owner, Guid.NewGuid(), null, default)).Takeaway!.SessionId;
        var table = await shop.OpenTableAsync();
        SendRoundLine Line(Guid dish, Guid? size = null) => new(Guid.NewGuid(), dish, size, [], 1, null);

        // A table pays the menu price, and takeaway its own price and the packing.
        Assert.Equal(201, (await shop.SendAsync(table, 320, Line(tikka.Id))).StatusCode);
        Assert.Equal("price_changed", (await shop.SendAsync(takeaway, 330, Line(tikka.Id))).Code);
        Assert.Equal(201, (await shop.SendAsync(takeaway, 310, Line(tikka.Id))).StatusCode);

        // The outlet's own price comes before the takeaway price for every outlet, and its own takeaway price before both.
        await shop.Menu.UpsertOutletMenuItemAsync(shop.Tenant, shop.Outlet, tikka.Id, new(PriceOverride: 340), null);
        Assert.Equal(201, (await shop.SendAsync(takeaway, 350, Line(tikka.Id))).StatusCode);
        tikka = await shop.SaveAsync(tikka, dish => dish with { OrderPrices = [new(null, "takeaway", 300), new(shop.Outlet, "takeaway", 380)] });
        Assert.Equal(201, (await shop.SendAsync(takeaway, 390, Line(tikka.Id))).StatusCode);
        Assert.Equal(201, (await shop.SendAsync(table, 340, Line(tikka.Id))).StatusCode);

        // The order screen is told the same prices.
        var told = System.Text.Json.JsonSerializer.SerializeToElement((await shop.Orders.EffectivePricesAsync(shop.Tenant, shop.Outlet, shop.Owner, default)).Data)
            .GetProperty("orderPrices").EnumerateArray().Where(price => price.GetProperty("MenuItemId").GetGuid() == tikka.Id).ToArray();
        Assert.Equal([("takeaway", 380m)], told.Select(price => (price.GetProperty("OrderType").GetString(), price.GetProperty("Price").GetDecimal())));

        // Each size has its own, and an outlet's own price for a size counts too.
        var biryani = await shop.AddDishAsync("Biryani", 0, dish => dish with { Variants = [new("Half", 120, OrderPrices: [new(null, "takeaway", 130)]), new("Full", 220)] });
        var half = biryani.Variants.Single(size => size.Name == "Half");
        var full = biryani.Variants.Single(size => size.Name == "Full");
        Assert.Equal(130m, Assert.Single(half.OrderPrices!).Price);
        Assert.Equal(201, (await shop.SendAsync(takeaway, 350, Line(biryani.Id, half.Id), Line(biryani.Id, full.Id))).StatusCode);
        await shop.Sql("INSERT INTO public.outlet_variant_overrides(tenant_id,outlet_id,variant_id,price_override,is_available) VALUES(@t,@o,@v,125,true)",
            ("t", shop.Tenant), ("o", shop.Outlet), ("v", half.Id));
        Assert.Equal(201, (await shop.SendAsync(takeaway, 125, Line(biryani.Id, half.Id))).StatusCode);

        // An older screen leaves the prices alone, and an empty list clears them.
        biryani = await shop.SaveAsync(biryani, dish => dish with { Description = "Rice" });
        Assert.Single(biryani.Variants.Single(size => size.Name == "Half").OrderPrices!);
        tikka = await shop.SaveAsync(tikka, dish => dish with { OrderPrices = [] });
        Assert.Empty(tikka.OrderPrices!);

        // The bill charges what the ticket said.
        var invoice = await shop.BillAsync(takeaway);
        Assert.Equal([12500L, 13000L, 22000L, 30000L, 34000L, 38000L], invoice.Bill.Lines.Select(line => line.UnitMinor).Order());
    }

    [OrderDisposableFact]
    public async Task ABulkChangeRaisesOnlyTheDeliveryPrices()
    {
        await using var shop = await Shop.OpenAsync();
        var plain = await shop.AddDishAsync("Dal", 180);
        var sized = await shop.AddDishAsync("Curry", 0, dish => dish with { Variants = [new("Half", 100, OrderPrices: [new(null, "delivery", 120)]), new("Full", 200)] });
        var edited = await shop.Menu.BulkEditDishesAsync(shop.Tenant, new([new(plain.Id, plain.UpdatedAt), new(sized.Id, sized.UpdatedAt)],
            PriceChange: new("percent", 10, 5, "delivery"), TaxCategory: "Beverage", DietaryType: "non_veg"), null);
        Assert.Equal((2, 3), (edited.Data!.SavedCount, edited.Data.Prices.Count));
        plain = await shop.ReadAsync(plain.Id);
        sized = await shop.ReadAsync(sized.Id);
        Assert.Equal((180m, 200m, "beverage", "non_veg"), (plain.BasePrice, plain.OrderPrices!.Single().Price, plain.TaxCategory, plain.DietaryType));
        Assert.Equal([(100m, 130m), (200m, 220m)], sized.Variants.OrderBy(size => size.Price).Select(size => (size.Price, size.OrderPrices!.Single().Price)));
        Assert.Equal(400, (await shop.Menu.BulkEditDishesAsync(shop.Tenant, new([new(plain.Id, plain.UpdatedAt)], PriceChange: new("percent", 10, 0, "dine_in")), null)).StatusCode);
    }

    [OrderDisposableFact]
    public async Task ACategoryKitchenCooksWhatTheDishStationCannot()
    {
        await using var shop = await Shop.OpenAsync();
        var elsewhere = Guid.NewGuid();
        var farStation = Guid.NewGuid();
        await shop.Sql("INSERT INTO public.outlets(id,tenant_id,name) VALUES(@o,@t,'Other branch')", ("o", elsewhere), ("t", shop.Tenant));
        await shop.Sql("INSERT INTO public.kitchen_stations(id,tenant_id,outlet_id,name) VALUES(@s,@t,@o,'Far')", ("s", farStation), ("t", shop.Tenant), ("o", elsewhere));
        // The dish is cooked at the other branch, so this one cannot send it to a kitchen yet.
        var momo = await shop.AddDishAsync("Momo", 90, dish => dish with { StationId = farStation });
        var session = await shop.OpenTableAsync();
        var line = new SendRoundLine(Guid.NewGuid(), momo.Id, null, [], 1, null);
        Assert.Equal(409, (await shop.SendAsync(session, 90, line)).StatusCode);

        UpsertMenuCategoryRequest Category(params CategoryKitchenDto[] kitchens) => new(shop.CategoryName, Defaults: new("Food", 20, kitchens));
        Assert.Equal(400, (await shop.Menu.UpdateCategoryAsync(shop.Tenant, shop.Category, Category(new CategoryKitchenDto(shop.Outlet, farStation)))).StatusCode);
        var saved = (await shop.Menu.UpdateCategoryAsync(shop.Tenant, shop.Category, Category(new(shop.Outlet, shop.Station), new(elsewhere, farStation)))).Data!;
        Assert.Equal(("food", 20, 2), (saved.DefaultTaxCategory, saved.DefaultPrepMinutes, saved.Kitchens!.Count));
        Assert.Equal(201, (await shop.SendAsync(session, 90, line)).StatusCode);
        Assert.Equal("Hot", await shop.Sql("SELECT t.station_name FROM public.restaurant_kot_tickets t JOIN public.restaurant_kot_lines l ON l.ticket_id=t.id WHERE l.order_item_id=@i", ("i", line.LineId)));

        // A dish needs no station of its own once its category has a kitchen, and an older screen keeps the kitchens.
        saved = (await shop.Menu.UpdateCategoryAsync(shop.Tenant, shop.Category, new(shop.CategoryName))).Data!;
        Assert.Equal(2, saved.Kitchens!.Count);
        var added = await shop.Menu.BulkAddDishesAsync(shop.Tenant, new([new(1, shop.CategoryName, new(Guid.Empty, null, "Thukpa", null, null, null, "veg", false, true, 110, 0, 15, "food"))]));
        Assert.Empty(added.Data!.Problems);
        Assert.Equal(201, (await shop.SendAsync(session, 110, new SendRoundLine(Guid.NewGuid(), added.Data.DishIds!.Single(), null, [], 1, null))).StatusCode);
    }

    [OrderDisposableFact]
    public async Task ASoldOutDishComesBackAtTheTimeSet()
    {
        await using var shop = await Shop.OpenAsync();
        var paneer = await shop.AddDishAsync("Paneer", 200);
        var fish = await shop.AddDishAsync("Fish", 300);
        async Task<MenuItemDto> Here(Guid id) => (await shop.Menu.GetMenuItemsAsync(shop.Tenant, outletId: shop.Outlet)).Single(dish => dish.Id == id);
        Task DueNow() => shop.Sql("UPDATE public.menu_stock_returns SET returns_at=now()-interval '1 minute' WHERE tenant_id=@t", ("t", shop.Tenant));

        Assert.Equal(400, (await shop.Menu.ToggleAvailabilityAsync(shop.Tenant, paneer.Id, new(true, Until: "hour"), null)).StatusCode);
        await shop.Menu.ToggleAvailabilityAsync(shop.Tenant, paneer.Id, new(false, shop.Outlet, Until: "tomorrow"), null);
        await shop.Menu.ToggleAvailabilityAsync(shop.Tenant, fish.Id, new(false, Until: "hour"), null);
        var back = (await Here(paneer.Id)).BackInStockAt!.Value;
        Assert.InRange(back - DateTimeOffset.UtcNow, TimeSpan.Zero, TimeSpan.FromHours(24));
        Assert.Equal(6, ((DateTime)(await shop.Sql("SELECT returns_at AT TIME ZONE t.timezone FROM public.menu_stock_returns r JOIN public.tenants t ON t.id=r.tenant_id WHERE r.menu_item_id=@d", ("d", paneer.Id)))!).Hour);
        await shop.Upkeep.ReturnDueAsync();
        Assert.False((await Here(paneer.Id)).EffectiveAvailable);

        await DueNow();
        await shop.Upkeep.ReturnDueAsync();
        Assert.Equal((true, true), ((await Here(paneer.Id)).EffectiveAvailable, (await Here(fish.Id)).EffectiveAvailable));
        Assert.Null((await Here(fish.Id)).BackInStockAt);
        Assert.Equal("Back in stock at the time set", (await shop.Menu.GetAvailabilityLogsAsync(shop.Tenant, fish.Id)).Data![0].Reason);

        // Selling it out again with no time, one by one or in bulk, or archiving it, forgets the earlier time.
        await shop.Menu.ToggleAvailabilityAsync(shop.Tenant, fish.Id, new(false, Until: "hour"), null);
        fish = await shop.ReadAsync(fish.Id);
        await shop.Menu.BulkEditDishesAsync(shop.Tenant, new([new(fish.Id, fish.UpdatedAt)], IsAvailable: false), null);
        await shop.Menu.ToggleAvailabilityAsync(shop.Tenant, paneer.Id, new(false, Until: "hour"), null);
        await shop.Menu.SetMenuItemArchivedAsync(shop.Tenant, paneer.Id, true);
        await DueNow();
        await shop.Upkeep.ReturnDueAsync();
        Assert.False((await shop.ReadAsync(fish.Id)).IsAvailable);
        Assert.False((await shop.ReadAsync(paneer.Id)).IsAvailable);
    }

    [OrderDisposableFact]
    public async Task AListAddsChangesAndCanBeTakenBack()
    {
        await using var shop = await Shop.OpenAsync();
        var dal = await shop.AddDishAsync("Dal", 180, dish => dish with { ShortCode = "D1" + shop.Outlet.ToString("N")[..6] });
        var rice = await shop.AddDishAsync("Rice", 140, dish => dish with { ShortCode = "R1" + shop.Outlet.ToString("N")[..6] });
        var breakfast = (await shop.Extras.SaveTimedMenuAsync(shop.Tenant, null, new(shop.Named("Breakfast"), [0, 1, 2, 3, 4, 5, 6], new(7, 0), new(11, 0), [dal.Id]))).Data!;
        BulkAddDish Row(int row, string name, Guid? id = null, decimal price = 50) =>
            new(row, shop.CategoryName, new(Guid.Empty, shop.Station, name, null, null, null, "veg", false, true, price, 0, 15, "food"), id);

        // Every problem of a dish is named at once, and good dishes are not blamed for bad ones.
        var bad = Row(2, "Dal") with { Dish = Row(2, "Dal").Dish with { StationId = Guid.NewGuid(), ShortCode = dal.ShortCode } };
        var check = await shop.Menu.BulkAddDishesAsync(shop.Tenant, new([bad, Row(3, "Papad")], CheckOnly: true));
        Assert.Equal([2, 2, 2], check.Data!.Problems.Select(problem => problem.Row));

        // One list adds a dish and a combo that holds it, and changes two dishes that swap their codes.
        var (naan, thali, sweets) = (Guid.NewGuid(), Guid.NewGuid(), shop.Named("Sweets"));
        var list = new[]
        {
            Row(2, "Naan", naan) with { Outlets = [new(shop.Outlet, true, 60)], Dish = Row(2, "Naan").Dish with { OrderPrices = [new(null, "delivery", 55)], TimedMenuIds = [breakfast.Id] } },
            Row(3, "Thali", thali, 299) with { Dish = Row(3, "Thali", null, 299).Dish with { ComboItems = [new(dal.Id), new(naan, null, 2)] } },
            new BulkAddDish(4, shop.CategoryName, Shop.RequestFor(dal) with { BasePrice = 190, ShortCode = rice.ShortCode }, dal.Id),
            new BulkAddDish(5, shop.CategoryName, Shop.RequestFor(rice) with { ShortCode = dal.ShortCode }, rice.Id),
            new BulkAddDish(6, sweets, Row(6, "Jalebi").Dish)
        };
        var saved = await shop.Menu.BulkAddDishesAsync(shop.Tenant, new(list), default, shop.Owner);
        Assert.True(saved.Succeeded, saved.ErrorMessage);
        Assert.Empty(saved.Data!.Problems);
        Assert.Equal(5, saved.Data.SavedCount);
        var naanNow = await shop.ReadAsync(naan);
        Assert.Equal((60m, 55m, breakfast.Id), (naanNow.OutletOverrides.Single().PriceOverride, naanNow.OrderPrices!.Single().Price, naanNow.TimedMenuIds!.Single()));
        Assert.Equal(2, (await shop.ReadAsync(thali)).ComboItems!.Count);
        var (dalNow, riceNow) = (await shop.ReadAsync(dal.Id), await shop.ReadAsync(rice.Id));
        Assert.Equal((190m, rice.ShortCode, dal.ShortCode), (dalNow.BasePrice, dalNow.ShortCode, riceNow.ShortCode));

        // The same list again changes nothing, because the dishes moved on since it was made.
        Assert.NotEmpty((await shop.Menu.BulkAddDishesAsync(shop.Tenant, new(list[2..4]))).Data!.Problems);

        var jalebi = await shop.ReadAsync(saved.Data.DishIds![4]);
        BulkEditDish Version(MenuItemDto dish) => new(dish.Id, dish.UpdatedAt);
        var undo = new UndoBulkRequest([Version(naanNow), Version(await shop.ReadAsync(thali)), Version(jalebi)], saved.Data.NewCategoryIds,
            [new(4, shop.CategoryName, Shop.RequestFor(dal) with { ExpectedUpdatedAt = dalNow.UpdatedAt }, dal.Id),
             new(5, shop.CategoryName, Shop.RequestFor(rice) with { ExpectedUpdatedAt = riceNow.UpdatedAt }, rice.Id)]);
        // Too late once one of its dishes was changed.
        await shop.SaveAsync(jalebi, dish => dish with { BasePrice = 70 });
        Assert.Equal(409, (await shop.Menu.UndoBulkAsync(shop.Tenant, undo, shop.Owner)).StatusCode);
        Assert.Equal(190m, (await shop.ReadAsync(dal.Id)).BasePrice);

        undo = undo with { Added = [undo.Added![0], undo.Added[1], Version(await shop.ReadAsync(jalebi.Id))] };
        Assert.Equal(200, (await shop.Menu.UndoBulkAsync(shop.Tenant, undo, shop.Owner)).StatusCode);
        Assert.Null(await shop.ReadAsync(naan));
        Assert.Equal((180m, dal.ShortCode), ((await shop.ReadAsync(dal.Id)).BasePrice, (await shop.ReadAsync(dal.Id)).ShortCode));
        Assert.DoesNotContain(await shop.Menu.GetCategoriesAsync(shop.Tenant), category => category.Name == sweets);
        await shop.Extras.DeleteTimedMenuAsync(shop.Tenant, breakfast.Id);
    }

    [OrderDisposableFact]
    public async Task APhotoIsKeptWhileADishUsesIt()
    {
        await using var shop = await Shop.OpenAsync();
        byte[] picture = [0xFF, 0xD8, 0xFF, 1, 2, 3];
        var used = await shop.Upkeep.SaveAsync(shop.Tenant, new("image/jpeg", picture));
        var unused = await shop.Upkeep.SaveAsync(shop.Tenant, new("image/jpeg", picture));
        await shop.AddDishAsync("Pictured", 10, dish => dish with { ImageUrl = "/api/menu-photos/" + used });
        await shop.Sql("UPDATE public.menu_photos SET created_at=now()-interval '2 days' WHERE id=ANY(@ids)", ("ids", new[] { used, unused }));
        await shop.Upkeep.SaveAsync(shop.Tenant, new("image/jpeg", picture));
        Assert.Equal(picture, (await shop.Upkeep.FindAsync(used))!.Content);
        Assert.Null(await shop.Upkeep.FindAsync(unused));
    }
}
