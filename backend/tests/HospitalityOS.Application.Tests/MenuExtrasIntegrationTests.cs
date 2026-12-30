using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Application.DTOs.Menu;
using HospitalityOS.Application.Services;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

/// <summary>Shared add-ons, HSN codes, packing charges, area prices, timed menus and combos, from the menu to the kitchen and the bill.</summary>
[Collection(TenantBillSettings.Collection)]
public sealed partial class MenuExtrasIntegrationTests
{
    [OrderDisposableFact]
    public async Task ASharedAddOnGroupIsEditedOnceForEveryDish()
    {
        await using var shop = await Shop.OpenAsync();
        var pizza = await shop.AddDishAsync("Pizza", 200);
        var pasta = await shop.AddDishAsync("Pasta", 180);
        var garlicBread = await shop.AddDishAsync("Garlic Bread", 90);

        var group = (await shop.Extras.SaveSharedAddonGroupAsync(shop.Tenant, null, new(shop.Named("Toppings"), 0, 2,
            [new("Cheese", 30), new("Olives", 20)], [pizza.Id, pasta.Id]))).Data!;
        Assert.Equal(2, group.DishIds.Count);
        var cheese = group.Options.Single(option => option.Name == "Cheese");
        var onPizza = Assert.Single((await shop.ReadAsync(pizza.Id)).ModifierGroups);
        Assert.Equal((group.Id, 2), (onPizza.SharedGroupId!.Value, onPizza.Options.Count));

        // One edit reaches every dish, and an add-on that stays keeps its id, so outlet prices for it stay too.
        var cheeseOnPizza = onPizza.Options.Single(option => option.Name == "Cheese").Id;
        group = (await shop.Extras.SaveSharedAddonGroupAsync(shop.Tenant, group.Id, new(shop.Named("Extra toppings"), 1, 3,
            [new("Cheese", 40, Id: cheese.Id), new("Mushroom", 25)], [pizza.Id, garlicBread.Id]))).Data!;
        onPizza = Assert.Single((await shop.ReadAsync(pizza.Id)).ModifierGroups);
        Assert.Equal((shop.Named("Extra toppings"), 1, 3), (onPizza.Name, onPizza.MinSelections, onPizza.MaxSelections));
        Assert.Equal([(cheeseOnPizza, 40m)], onPizza.Options.Where(option => option.Name == "Cheese").Select(option => (option.Id, option.Price)));
        Assert.Equal(["Cheese", "Mushroom"], onPizza.Options.Select(option => option.Name));
        Assert.Empty((await shop.ReadAsync(pasta.Id)).ModifierGroups);
        Assert.Equal(2, Assert.Single((await shop.ReadAsync(garlicBread.Id)).ModifierGroups).Options.Count);

        // The dish form can attach the group too, whatever options it sends, and one dish can take its own copy.
        pasta = await shop.SaveAsync(await shop.ReadAsync(pasta.Id), dish => dish with { ModifierGroups = [new("Old name", SharedGroupId: group.Id)] });
        Assert.Equal(40m, Assert.Single(pasta.ModifierGroups).Options[0].Price);
        var attached = pasta.ModifierGroups[0];
        pasta = await shop.SaveAsync(pasta, dish => dish with
        {
            ModifierGroups = [new("Pasta toppings", 0, 1, 0, attached.Options.Select(option => new UpsertModifierOptionRequest(option.Name, 15, option.DietaryType, Id: option.Id)).ToArray(), attached.Id)]
        });
        Assert.Null(pasta.ModifierGroups[0].SharedGroupId);
        await shop.Extras.SaveSharedAddonGroupAsync(shop.Tenant, group.Id, new(shop.Named("Extra toppings"), 0, 3, [new("Cheese", 50, Id: cheese.Id)], null));
        Assert.Equal([15m, 15m], (await shop.ReadAsync(pasta.Id)).ModifierGroups[0].Options.Select(option => option.Price));
        Assert.Equal(50m, Assert.Single((await shop.ReadAsync(pizza.Id)).ModifierGroups[0].Options).Price);

        // Deleting it leaves its add-ons on the dishes, now their own.
        Assert.Equal(204, (await shop.Extras.DeleteSharedAddonGroupAsync(shop.Tenant, group.Id)).StatusCode);
        onPizza = Assert.Single((await shop.ReadAsync(pizza.Id)).ModifierGroups);
        Assert.Null(onPizza.SharedGroupId);
        Assert.Single(onPizza.Options);
        Assert.Equal(409, (await shop.Menu.UpdateMenuItemAsync(shop.Tenant, pizza.Id,
            Shop.RequestFor(await shop.ReadAsync(pizza.Id)) with { ModifierGroups = [new("x", Id: onPizza.Id, SharedGroupId: group.Id)] })).StatusCode);
    }

    [OrderDisposableFact]
    public async Task AreaPricePackingChargeAndHsnCodeReachTheOrderAndTheBill()
    {
        await using var shop = await Shop.OpenAsync();
        var tikka = await shop.AddDishAsync("Tikka", 200, dish => dish with { HsnCode = "9963 31", PackingCharge = 10 });
        var biryani = await shop.AddDishAsync("Biryani", 0, dish => dish with { Variants = [new("Half", 120), new("Full", 220)], PackingCharge = 15 });
        Assert.Equal(("996331", 10m), (tikka.HsnCode, tikka.PackingCharge));
        var full = biryani.Variants.Single(variant => variant.Name == "Full").Id;

        var saved = await shop.Extras.SaveAreaPricesAsync(shop.Tenant, shop.Area, new([new(tikka.Id, null, 230), new(biryani.Id, full, 260)]));
        Assert.Equal(2, saved.Data!.Prices.Count);
        Assert.Equal(400, (await shop.Extras.SaveAreaPricesAsync(shop.Tenant, shop.Area, new([new(biryani.Id, null, 1)]))).StatusCode);

        // At a table in the area: its prices, and nothing for packing.
        var session = await shop.OpenTableAsync();
        Assert.Equal("price_changed", (await shop.SendAsync(session, 200, new SendRoundLine(Guid.NewGuid(), tikka.Id, null, [], 1, null))).Code);
        var round = new SendRoundRequest(Guid.NewGuid(), [new(Guid.NewGuid(), tikka.Id, null, [], 1, null), new(Guid.NewGuid(), biryani.Id, full, [], 2, null)], 750, false);
        Assert.Equal(201, (await shop.Tickets.SendRoundAsync(shop.Tenant, shop.Outlet, shop.Owner, session, round, default)).StatusCode);
        // The ticket names the area, so the order screen shows the same prices.
        Assert.Equal(shop.Area, (await shop.Tickets.TicketAsync(shop.Tenant, shop.Outlet, shop.Owner, session, default)).Ticket!.AreaId);
        // The other size has no area price, so it costs what it always does.
        Assert.Equal(201, (await shop.SendAsync(session, 120, new SendRoundLine(Guid.NewGuid(), biryani.Id, biryani.Variants.Single(v => v.Name == "Half").Id, [], 1, null))).StatusCode);
        var effective = System.Text.Json.JsonSerializer.Serialize((await shop.Orders.EffectivePricesAsync(shop.Tenant, shop.Outlet, shop.Owner, default)).Data);
        Assert.Contains("areaPrices", effective);
        Assert.Contains(shop.Area.ToString(), effective);

        // Takeaway: the usual price and one packing charge for each portion, which the kitchen does not see.
        var takeaway = (await shop.Dining.OpenTakeawayAsync(shop.Tenant, shop.Outlet, shop.Owner, Guid.NewGuid(), null, default)).Takeaway!.SessionId;
        var packed = new SendRoundRequest(Guid.NewGuid(), [new(Guid.NewGuid(), tikka.Id, null, [], 2, null)], 420, false);
        Assert.Equal(201, (await shop.Tickets.SendRoundAsync(shop.Tenant, shop.Outlet, shop.Owner, takeaway, packed, default)).StatusCode);
        // A retried send is still the same round.
        Assert.Equal(200, (await shop.Tickets.SendRoundAsync(shop.Tenant, shop.Outlet, shop.Owner, takeaway, packed, default)).StatusCode);
        var line = (await shop.Tickets.TicketAsync(shop.Tenant, shop.Outlet, shop.Owner, takeaway, default)).Ticket!.Rounds.Single().Lines.Single();
        Assert.Equal((420m, "Packing charge"), (line.LineTotal, line.Modifiers.Single()));
        Assert.Empty(line.ModifierOptionIds);
        Assert.Equal("[]", await shop.Sql("SELECT modifiers::text FROM public.restaurant_kot_lines WHERE order_item_id=@i", ("i", packed.Lines[0].LineId)));

        var invoice = await shop.BillAsync(takeaway);
        var billed = Assert.Single(invoice.Bill.Lines);
        Assert.Equal(("996331", 20000L, 1000L), (billed.HsnCode, billed.UnitMinor, billed.ModifierMinor));
        // 5% GST is on the dish and its packing: 420 + 21.
        Assert.Equal((42000L, 2100L, 44100L), (invoice.Bill.Totals.TaxableMinor, invoice.Bill.Totals.TaxMinor, invoice.Bill.Totals.TotalMinor));
    }

    [OrderDisposableFact]
    public async Task ADishOnATimedMenuIsSoldOnlyWhileThatMenuIsOn()
    {
        await using var shop = await Shop.OpenAsync();
        var poha = await shop.AddDishAsync("Poha", 60);
        var dal = await shop.AddDishAsync("Dal", 150);
        // A menu that ended a minute before now, by the restaurant's own clock.
        var now = TimeOnly.FromDateTime(((DateTime)(await shop.Sql("SELECT now() AT TIME ZONE timezone FROM public.tenants WHERE id=@t", ("t", shop.Tenant)))!));
        var today = (int)((DateTime)(await shop.Sql("SELECT now() AT TIME ZONE timezone FROM public.tenants WHERE id=@t", ("t", shop.Tenant)))!).DayOfWeek;
        var over = new SaveTimedMenuRequest(shop.Named("Breakfast"), [0, 1, 2, 3, 4, 5, 6], now.AddMinutes(-20), now.AddMinutes(-10), [poha.Id]);
        var breakfast = (await shop.Extras.SaveTimedMenuAsync(shop.Tenant, null, over)).Data!;
        Assert.False(breakfast.IsOnNow);
        Assert.Equal(409, (await shop.Extras.SaveTimedMenuAsync(shop.Tenant, null, over)).StatusCode);

        var session = await shop.OpenTableAsync();
        var refused = await shop.SendAsync(session, null, new SendRoundLine(Guid.NewGuid(), poha.Id, null, [], 1, null));
        Assert.Equal((409, "not_on_sale"), (refused.StatusCode, refused.Code));
        Assert.StartsWith("Poha is not served at this time.", refused.Error);
        Assert.Equal(201, (await shop.SendAsync(session, null, new SendRoundLine(Guid.NewGuid(), dal.Id, null, [], 1, null))).StatusCode);

        // On a second menu that is on now, it is sold. On the wrong day it is not.
        var allDay = new SaveTimedMenuRequest(shop.Named("Snacks"), [today], now.AddMinutes(-10), now.AddMinutes(30), [poha.Id]);
        var snacks = (await shop.Extras.SaveTimedMenuAsync(shop.Tenant, null, allDay)).Data!;
        if (now.AddMinutes(-10) < now) // Just after midnight this menu belongs to yesterday.
        {
            Assert.True(snacks.IsOnNow);
            Assert.Equal(201, (await shop.SendAsync(session, 60, new SendRoundLine(Guid.NewGuid(), poha.Id, null, [], 1, null))).StatusCode);
            await shop.Extras.SaveTimedMenuAsync(shop.Tenant, snacks.Id, allDay with { Days = [(today + 3) % 7] });
            Assert.Equal(409, (await shop.SendAsync(session, 60, new SendRoundLine(Guid.NewGuid(), poha.Id, null, [], 1, null))).StatusCode);
        }

        // With its menus deleted it is sold all day again.
        await shop.Extras.DeleteTimedMenuAsync(shop.Tenant, snacks.Id);
        await shop.Extras.DeleteTimedMenuAsync(shop.Tenant, breakfast.Id);
        Assert.Equal(201, (await shop.SendAsync(session, 60, new SendRoundLine(Guid.NewGuid(), poha.Id, null, [], 1, null))).StatusCode);
    }

    [OrderDisposableFact]
    public async Task AComboPrintsItsContentsAndStopsSellingWhenAPartRunsOut()
    {
        await using var shop = await Shop.OpenAsync();
        var naan = await shop.AddDishAsync("Naan", 40);
        var curry = await shop.AddDishAsync("Curry", 0, dish => dish with { Variants = [new("Half", 120), new("Full", 220)] });
        var half = curry.Variants.Single(variant => variant.Name == "Half").Id;
        Assert.Equal("Choose a size of Curry for the combo.", (await shop.TryAddDishAsync("Bad", 1, dish => dish with { ComboItems = [new(curry.Id)] })).ErrorMessage);
        var meal = await shop.AddDishAsync("Meal", 180, dish => dish with { ComboItems = [new(curry.Id, half), new(naan.Id, null, 2)] });
        Assert.Equal([("Curry", "Half", 1), ("Naan", null, 2)], meal.ComboItems!.Select(item => (item.ItemName, item.VariantName, item.Quantity)));

        var session = await shop.OpenTableAsync();
        var line = new SendRoundLine(Guid.NewGuid(), meal.Id, null, [], 1, null);
        Assert.Equal(201, (await shop.SendAsync(session, 180, line)).StatusCode);
        var printed = (string)(await shop.Sql("SELECT string_agg(m->>'optionName', ', ' ORDER BY n) FROM public.restaurant_kot_lines l, jsonb_array_elements(l.modifiers) WITH ORDINALITY AS x(m,n) WHERE l.order_item_id=@i", ("i", line.LineId)))!;
        Assert.Equal("1 × Curry (Half), 2 × Naan", printed);

        // Selling out of the naan stops the combo, and the message says which.
        await shop.Menu.ToggleAvailabilityAsync(shop.Tenant, naan.Id, new(false), null);
        var refused = await shop.SendAsync(session, 180, line with { LineId = Guid.NewGuid() });
        Assert.StartsWith("Part of the combo Meal is sold out.", refused.Error);
        await shop.Menu.ToggleAvailabilityAsync(shop.Tenant, naan.Id, new(true), null);
        Assert.Equal(201, (await shop.SendAsync(session, 180, line with { LineId = Guid.NewGuid() })).StatusCode);

        // A dish or size in a combo cannot be taken away underneath it.
        Assert.Contains("'Meal'", (await shop.Menu.DeleteMenuItemAsync(shop.Tenant, naan.Id)).ErrorMessage);
        Assert.Contains("'Meal'", (await shop.Menu.SetMenuItemArchivedAsync(shop.Tenant, naan.Id, true)).ErrorMessage);
        var withoutHalf = Shop.RequestFor(await shop.ReadAsync(curry.Id));
        withoutHalf = withoutHalf with { Variants = withoutHalf.Variants!.Where(variant => variant.Id != half).ToArray(), DeleteChildIds = [half] };
        Assert.Equal("A combo uses a size you removed. Take it out of the combo first.",
            (await shop.Menu.UpdateMenuItemAsync(shop.Tenant, curry.Id, withoutHalf)).ErrorMessage);
        Assert.Contains("'Meal'", (await shop.Menu.UpdateMenuItemAsync(shop.Tenant, naan.Id, Shop.RequestFor(await shop.ReadAsync(naan.Id)) with { ComboItems = [new(curry.Id, half)] })).ErrorMessage);

        // An older screen that knows nothing of combos leaves the contents alone. An empty list makes it an ordinary dish.
        meal = await shop.SaveAsync(meal, dish => dish with { BasePrice = 190, ComboItems = null });
        Assert.Equal(2, meal.ComboItems!.Count);
        meal = await shop.SaveAsync(meal, dish => dish with { ComboItems = [] });
        Assert.Empty(meal.ComboItems!);
        Assert.Equal(200, (await shop.Menu.SetMenuItemArchivedAsync(shop.Tenant, naan.Id, true)).StatusCode);
    }

    [OrderDisposableFact]
    public async Task BulkAddAndBulkEditSetTheNewFields()
    {
        await using var shop = await Shop.OpenAsync();
        var dips = (await shop.Extras.SaveSharedAddonGroupAsync(shop.Tenant, null, new(shop.Named("Dips"), 0, 1, [new("Mint", 10)], null))).Data!;
        BulkAddDish Row(int row, string name) => new(row, shop.CategoryName, new(Guid.Empty, shop.Station, name, null, null, null, "veg", false, true, 100, 0, 15, "food",
            ModifierGroups: [new("Dips", SharedGroupId: dips.Id)], HsnCode: "2106", PackingCharge: 5));
        var added = await shop.Menu.BulkAddDishesAsync(shop.Tenant, new([Row(1, "Samosa"), Row(2, "Kachori")]));
        Assert.Equal(2, added.Data!.SavedCount);
        var samosa = (await shop.Menu.GetMenuItemsAsync(shop.Tenant)).Single(dish => dish.CategoryId == shop.Category && dish.Name == "Samosa");
        Assert.Equal(("2106", 5m, "Mint"), (samosa.HsnCode, samosa.PackingCharge, samosa.ModifierGroups.Single().Options.Single().Name));

        var edited = await shop.Menu.BulkEditDishesAsync(shop.Tenant, new([new(samosa.Id, samosa.UpdatedAt)], HsnCode: "", PackingCharge: 8), null);
        Assert.Equal(1, edited.Data!.SavedCount);
        samosa = await shop.ReadAsync(samosa.Id);
        Assert.Equal((null, 8m), (samosa.HsnCode, samosa.PackingCharge));

        // A shared group deleted since the check saves nothing.
        await shop.Extras.DeleteSharedAddonGroupAsync(shop.Tenant, dips.Id);
        Assert.Equal(409, (await shop.Menu.BulkAddDishesAsync(shop.Tenant, new([Row(1, "Vada")]))).StatusCode);
    }

    /// <summary>A new outlet of the test restaurant with one area, table, station and category.</summary>
    private sealed class Shop : IAsyncDisposable
    {
        private readonly NpgsqlConnection db;
        private readonly NpgsqlDbConnectionFactory factory;
        private readonly BillingRepository billing;
        private readonly KotRepository kot;
        private Guid table;

        public required Guid Tenant { get; init; }
        public required Guid Owner { get; init; }
        public Guid Outlet { get; } = Guid.NewGuid();
        public Guid Category { get; } = Guid.NewGuid();
        public Guid Station { get; } = Guid.NewGuid();
        public Guid Area { get; private set; }
        public string CategoryName => Named("Extras");
        public MenuService Menu { get; }
        public MenuExtrasService Extras { get; }
        public MenuUpkeepRepository Upkeep { get; }
        public LiveDiningRepository Dining { get; }
        public OrderRepository Orders { get; }
        public IDiningTicketRepository Tickets => Orders;

        private Shop(NpgsqlConnection db, IConfiguration config)
        {
            this.db = db;
            factory = new NpgsqlDbConnectionFactory(config);
            var menu = new MenuRepository(factory);
            Menu = new MenuService(menu);
            Upkeep = new MenuUpkeepRepository(factory);
            Extras = new MenuExtrasService(new MenuExtrasRepository(factory), menu);
            Dining = new LiveDiningRepository(config);
            Orders = new OrderRepository(config);
            billing = new BillingRepository(config);
            kot = new KotRepository(config);
        }

        /// <summary>Unique for this run, so repeated runs on one database do not share names.</summary>
        public string Named(string name) => $"{name} {Outlet:N}";

        public static async Task<Shop> OpenAsync(bool outletPricing = false)
        {
            var connection = Environment.GetEnvironmentVariable("HOS_ORDER_TEST_CONNECTION")
                ?? throw new InvalidOperationException("Set disposable test connection.");
            var config = new ConfigurationBuilder().AddInMemoryCollection(
                new Dictionary<string, string?> { ["ConnectionStrings:DefaultConnection"] = AppLogin.For(connection), ["OutletPricing:Enabled"] = outletPricing ? "true" : null }).Build();
            var db = new NpgsqlConnection(connection);
            await db.OpenAsync();
            var shop = new Shop(db, config)
            {
                Tenant = Guid.Parse(Environment.GetEnvironmentVariable("HOS_ORDER_TEST_TENANT")!),
                Owner = Guid.Parse(Environment.GetEnvironmentVariable("HOS_ORDER_TEST_OWNER")!)
            };
            Assert.Equal("YES", await shop.Sql("SELECT current_setting('hospitalityos.disposable',true)"));
            await shop.Sql("INSERT INTO public.outlets(id,tenant_id,name) VALUES(@o,@t,'Menu extras fixture')", ("o", shop.Outlet), ("t", shop.Tenant));
            shop.Area = (Guid)(await shop.Sql("INSERT INTO public.dining_areas(outlet_id,name) VALUES(@o,'AC Hall') RETURNING id", ("o", shop.Outlet)))!;
            shop.table = (Guid)(await shop.Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(@o,@a,'E1',4) RETURNING id", ("o", shop.Outlet), ("a", shop.Area)))!;
            await shop.Sql("INSERT INTO public.menu_categories(id,tenant_id,name,slug) VALUES(@c,@t,@n,@s)",
                ("c", shop.Category), ("t", shop.Tenant), ("n", shop.CategoryName), ("s", shop.CategoryName.ToLowerInvariant().Replace(' ', '-')));
            await shop.Sql("INSERT INTO public.kitchen_stations(id,tenant_id,outlet_id,name) VALUES(@s,@t,@o,'Hot')", ("s", shop.Station), ("t", shop.Tenant), ("o", shop.Outlet));

            var policy = $"Billing:Policies:{shop.Tenant:D}:{shop.Outlet:D}:";
            foreach (var (key, value) in new[]
                     {
                         ("Approved", "true"), ("TableBillEnabled", "true"), ("Receipt:Approved", "true"), ("Receipt:Series", "MEX"),
                         ("Receipt:SellerLegalName", "Test seller"), ("Receipt:SellerAddress", "Test address"), ("Receipt:Gstin", "TESTGSTIN"),
                         ("Categories:food:Treatment", "IntraState"), ("Categories:food:PriceMode", "Exclusive"),
                         ("Categories:food:CgstBps", "250"), ("Categories:food:SgstBps", "250"), ("Categories:food:IgstBps", "0")
                     })
            {
                config[policy + key] = value;
            }
            return shop;
        }

        public async Task<object?> Sql(string sql, params (string, object)[] args)
        {
            await using var cmd = new NpgsqlCommand(sql, db);
            foreach (var (name, value) in args) cmd.Parameters.AddWithValue(name, value);
            return await cmd.ExecuteScalarAsync();
        }

        public Task<MenuResult<MenuItemDto>> TryAddDishAsync(string name, decimal price, Func<UpsertMenuItemRequest, UpsertMenuItemRequest>? with = null)
        {
            var dish = new UpsertMenuItemRequest(Category, Station, name, null, null, null, "veg", false, true, price, 0, 15, "food");
            return Menu.CreateMenuItemAsync(Tenant, with?.Invoke(dish) ?? dish);
        }

        public async Task<MenuItemDto> AddDishAsync(string name, decimal price, Func<UpsertMenuItemRequest, UpsertMenuItemRequest>? with = null)
        {
            var added = await TryAddDishAsync(name, price, with);
            Assert.True(added.Succeeded, added.ErrorMessage);
            return added.Data!;
        }

        public async Task<MenuItemDto> ReadAsync(Guid id) => (await Menu.GetMenuItemByIdAsync(Tenant, id)).Data!;

        /// <summary>What the dish form sends for a dish saved with no changes.</summary>
        public static UpsertMenuItemRequest RequestFor(MenuItemDto dish) => new(
            dish.CategoryId, dish.StationId, dish.Name, dish.ShortCode, dish.Description, dish.ImageUrl, dish.DietaryType, dish.IsBestseller,
            dish.IsAvailable, dish.BasePrice, dish.CostPrice, dish.PrepTimeMinutes, dish.TaxCategory,
            dish.Variants.Select(v => new UpsertMenuItemVariantRequest(v.Name, v.Price, v.CostPrice, v.Sku, v.SortOrder, v.IsAvailable, v.Id)).ToArray(),
            dish.ModifierGroups.Select(g => new UpsertModifierGroupRequest(g.Name, g.MinSelections, g.MaxSelections, g.SortOrder,
                g.Options.Select(o => new UpsertModifierOptionRequest(o.Name, o.Price, o.DietaryType, o.IsAvailable, o.SortOrder, o.Id)).ToArray(), g.Id, g.SharedGroupId)).ToArray(),
            dish.UpdatedAt);

        public async Task<MenuItemDto> SaveAsync(MenuItemDto dish, Func<UpsertMenuItemRequest, UpsertMenuItemRequest> change)
        {
            var saved = await Menu.UpdateMenuItemAsync(Tenant, dish.Id, change(RequestFor(dish)));
            Assert.True(saved.Succeeded, saved.ErrorMessage);
            return saved.Data!;
        }

        public async Task<Guid> OpenTableAsync()
        {
            Assert.Equal(204, (await Dining.ChangeAsync(Tenant, Outlet, Owner, table, LiveTableAction.Open, 0, 2, default)).StatusCode);
            return (await Dining.ReadAsync(Tenant, Outlet, Owner, default)).Single(x => x.TableId == table).SessionId!.Value;
        }

        public Task<SendRoundResult> SendAsync(Guid session, decimal? expected, params SendRoundLine[] lines) =>
            Tickets.SendRoundAsync(Tenant, Outlet, Owner, session, new(Guid.NewGuid(), lines, expected, false), default);

        public async Task<BillReceipt> BillAsync(Guid session)
        {
            foreach (var ticket in (await Tickets.TicketAsync(Tenant, Outlet, Owner, session, default)).Ticket!.Rounds.SelectMany(r => r.KitchenTickets))
            {
                var version = ticket.Version;
                foreach (var step in new[] { "start", "ready", "serve" })
                    Assert.Equal(200, (await kot.TransitionAsync(Tenant, Outlet, Owner, ticket.Id, version++, step, default)).StatusCode);
            }
            var scope = new BillingScope(Tenant, Outlet, Owner);
            var estimate = Assert.IsType<SessionEstimate>((await billing.CashierEstimateAsync(scope, session, default)).Data);
            var request = Assert.IsType<BillRequestReceipt>((await billing.CashierRequestAsync(scope, session, new(Guid.NewGuid(), estimate.Revision), default)).Data);
            var preview = Assert.IsType<SessionInvoice>((await billing.PreviewSessionAsync(scope, session, new(request.RequestId, estimate.Revision), default)).Data);
            var issued = await billing.IssueSessionAsync(scope, session, new(request.RequestId, Guid.NewGuid(), preview.PreviewFingerprint), default);
            Assert.Equal(BillingOutcome.Created, issued.Outcome);
            return Assert.IsType<BillReceipt>((await billing.ReceiptAsync(scope, issued.Data!.BillId!.Value, default)).Data);
        }

        public async ValueTask DisposeAsync()
        {
            // The other tests count the restaurant's menu, so this outlet's dishes go off sale. Bills and orders are append-only.
            await Sql("""
                DELETE FROM public.timed_menus WHERE id IN (SELECT timed_menu_id FROM public.timed_menu_items i JOIN public.menu_items m ON m.id=i.menu_item_id WHERE m.category_id=@c);
                UPDATE public.menu_items SET archived_at=now(),is_available=false WHERE category_id=@c;
                UPDATE public.menu_categories SET archived_at=now(),is_active=false WHERE id=@c;
                """, ("c", Category));
            await factory.DisposeAsync();
            await db.DisposeAsync();
        }
    }
}
