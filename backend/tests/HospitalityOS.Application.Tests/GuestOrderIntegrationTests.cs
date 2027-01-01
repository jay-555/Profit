using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

/// <summary>A guest's scan on a disposable database: what the menu shows, what can be ordered, and when a table is refused.</summary>
public sealed class GuestOrderIntegrationTests
{
    [OrderDisposableFact]
    public async Task GuestSeesTheOutletMenuAndSendsAnOrderForStaffToAccept()
    {
        var connection = Environment.GetEnvironmentVariable("HOS_ORDER_TEST_CONNECTION")
            ?? throw new InvalidOperationException("Set disposable test connection.");
        var tenant = Guid.Parse(Environment.GetEnvironmentVariable("HOS_ORDER_TEST_TENANT")!);
        var owner = Guid.Parse(Environment.GetEnvironmentVariable("HOS_ORDER_TEST_OWNER")!);
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["ConnectionStrings:DefaultConnection"] = AppLogin.For(connection),
            ["OutletPricing:Enabled"] = "true"
        }).Build();
        var codes = new TableQrRepository(configuration);
        var guests = new GuestOrderRepository(configuration);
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
        Guid outlet = Guid.NewGuid(), area = Guid.NewGuid(), table = Guid.NewGuid(), otherTable = Guid.NewGuid(), category = Guid.NewGuid();
        Guid paneer = Guid.NewGuid(), pizza = Guid.NewGuid(), openPrice = Guid.NewGuid(), soldOut = Guid.NewGuid();
        Guid small = Guid.NewGuid(), large = Guid.NewGuid(), crust = Guid.NewGuid(), thin = Guid.NewGuid(), session = Guid.NewGuid();
        string firstPhone = new('a', 64), secondPhone = new('b', 64);
        GuestOrderSubmission Paneer(int quantity = 1, decimal? total = null) =>
            new(Guid.NewGuid(), [new(paneer, null, [], quantity, "Less spicy")], total ?? 320m * quantity);

        try
        {
            await Sql("""
                INSERT INTO public.outlets(id,tenant_id,name) VALUES(@o,@t,'Guest fixture');
                INSERT INTO public.dining_areas(id,outlet_id,name) VALUES(@a,@o,'Hall');
                INSERT INTO public.dining_tables(id,outlet_id,area_id,label,seats) VALUES(@d,@o,@a,'7',4),(@e,@o,@a,'8',4);
                INSERT INTO public.menu_categories(id,tenant_id,name,slug) VALUES(@c,@t,'Guest mains',@slug);
                INSERT INTO public.menu_items(id,tenant_id,category_id,name,base_price,is_open_price) VALUES
                  (@paneer,@t,@c,'Paneer',280,false),(@pizza,@t,@c,'Pizza',0,false),(@open,@t,@c,'Fish of the day',500,true),(@sold,@t,@c,'Kulfi',90,false);
                INSERT INTO public.outlet_menu_items(tenant_id,outlet_id,menu_item_id,price_override,is_available) VALUES(@t,@o,@paneer,320,true),(@t,@o,@sold,NULL,false);
                INSERT INTO public.menu_item_variants(id,tenant_id,menu_item_id,name,price,cost_price,sort_order) VALUES(@small,@t,@pizza,'Small',150,60,1),(@large,@t,@pizza,'Large',250,90,2);
                INSERT INTO public.outlet_variant_overrides(tenant_id,outlet_id,variant_id,price_override,is_available,updated_by) VALUES(@t,@o,@small,175,true,@u),(@t,@o,@large,NULL,false,@u);
                INSERT INTO public.modifier_groups(id,tenant_id,menu_item_id,name,min_selections,max_selections) VALUES(@crust,@t,@pizza,'Crust',1,1);
                INSERT INTO public.modifier_options(id,tenant_id,modifier_group_id,name,price) VALUES(@thin,@t,@crust,'Thin',25);
                """, ("o", outlet), ("t", tenant), ("a", area), ("d", table), ("e", otherTable), ("c", category), ("slug", "guest-" + category.ToString("N")[..8]),
                ("paneer", paneer), ("pizza", pizza), ("open", openPrice), ("sold", soldOut), ("small", small), ("large", large), ("crust", crust), ("thin", thin), ("u", owner));
            await codes.CreateMissingCodesAsync(tenant, outlet, owner, ct);
            var token = (await codes.GetAsync(tenant, outlet, ct)).Codes.Single(code => code.TableId == table).Token;

            Assert.Null(await guests.MenuAsync(token, ct));
            Assert.Equal(404, (await guests.PlaceAsync(token, firstPhone, Paneer(), ct)).StatusCode);
            await codes.SetEnabledAsync(tenant, outlet, owner, true, ct);
            Assert.Null(await guests.MenuAsync(TableQrToken.New(), ct));

            var menu = (await guests.MenuAsync(token, ct))!;
            Assert.Equal(("7", "Guest fixture"), (menu.TableLabel, menu.OutletName));
            Assert.Null(menu.OrderingNote);
            var dishes = menu.Categories.Single(row => row.Id == category).Items;
            Assert.Equal(["Paneer", "Pizza"], dishes.Select(dish => dish.Name));
            Assert.Equal(320m, dishes[0].Price);
            Assert.Equal(new GuestMenuVariant(small, "Small", 175m), Assert.Single(dishes[1].Variants));

            // Sending the same order again gives the same order, even when both arrive together.
            var order = new GuestOrderSubmission(Guid.NewGuid(), [new(pizza, small, [thin], 2, null)], 400m);
            var twice = await Task.WhenAll(guests.PlaceAsync(token, firstPhone, order, ct), guests.PlaceAsync(token, firstPhone, order, ct));
            Assert.Equal([200, 201], twice.Select(result => result.StatusCode).Order());
            Assert.All(twice, result => Assert.Equal("waiting", result.Order!.Status));
            Assert.Equal(1L, await Sql("SELECT count(*) FROM public.guest_order_requests WHERE outlet_id=@o", ("o", outlet)));
            Assert.Equal(0L, await Sql("SELECT count(*) FROM public.restaurant_orders WHERE outlet_id=@o", ("o", outlet)));
            Assert.Equal(true, await Sql("SELECT session_id IS NULL AND guest_key_hash<>@k AND expires_at=created_at+interval '30 minutes' FROM public.guest_order_requests WHERE id=@r",
                ("k", firstPhone), ("r", order.RequestId)));
            var line = Assert.Single(twice[0].Order!.Lines);
            Assert.Equal(("Pizza", "Small", 200m, 2), (line.ItemName, line.VariantName, line.UnitPrice, line.Quantity));
            Assert.Equal(["Thin"], line.OptionNames);

            // Another phone cannot read or take over the order.
            Assert.Empty(await guests.OrdersAsync(token, secondPhone, ct));
            Assert.Equal(409, (await guests.PlaceAsync(token, secondPhone, order, ct)).StatusCode);

            // Old prices, sold out sizes and open price dishes are refused.
            Assert.Equal(GuestOrderRules.MenuChanged, (await guests.PlaceAsync(token, firstPhone, Paneer(total: 280m), ct)).Error);
            Assert.Equal(409, (await guests.PlaceAsync(token, firstPhone, new(Guid.NewGuid(), [new(pizza, large, [thin], 1, null)], 275m), ct)).StatusCode);
            Assert.Equal(409, (await guests.PlaceAsync(token, firstPhone, new(Guid.NewGuid(), [new(openPrice, null, [], 1, null)], 500m), ct)).StatusCode);

            // Three waiting orders are the most for one table. An expired one makes room.
            Assert.Equal(201, (await guests.PlaceAsync(token, firstPhone, Paneer(), ct)).StatusCode);
            Assert.Equal(201, (await guests.PlaceAsync(token, secondPhone, Paneer(2), ct)).StatusCode);
            Assert.Equal(409, (await guests.PlaceAsync(token, secondPhone, Paneer(), ct)).StatusCode);
            await Sql("UPDATE public.guest_order_requests SET created_at=now()-interval '31 minutes',expires_at=now()-interval '1 minute' WHERE id=@r", ("r", order.RequestId));
            Assert.Equal("expired", (await guests.OrdersAsync(token, firstPhone, ct)).Single(row => row.Id == order.RequestId).Status);

            // An open visit is remembered with the order.
            await Sql("""
                INSERT INTO public.live_dining_tables(table_id,tenant_id,outlet_id,status) VALUES(@d,@t,@o,'occupied');
                INSERT INTO public.dining_sessions(id,tenant_id,outlet_id,table_id,guest_count,opened_by,billing_mode) VALUES(@s,@t,@o,@d,2,@u,'session');
                INSERT INTO public.dining_session_table_assignments(session_id,table_id,tenant_id,outlet_id,assigned_by) VALUES(@s,@d,@t,@o,@u);
                """, ("d", table), ("t", tenant), ("o", outlet), ("s", session), ("u", owner));
            var joined = Paneer();
            Assert.Equal(201, (await guests.PlaceAsync(token, firstPhone, joined, ct)).StatusCode);
            Assert.Equal(session, await Sql("SELECT session_id FROM public.guest_order_requests WHERE id=@r", ("r", joined.RequestId)));

            // Once the bill is printed the menu still opens, but nothing more can be ordered.
            await Sql("DELETE FROM public.guest_order_requests WHERE outlet_id=@o AND id<>@r", ("o", outlet), ("r", joined.RequestId));
            await Sql("""
                INSERT INTO public.restaurant_orders(id,tenant_id,outlet_id,session_id,created_by,status) VALUES(@r,@t,@o,@s,@u,'confirmed');
                INSERT INTO public.session_bill_requests(id,tenant_id,outlet_id,session_id,operation_id,requested_by,revision,status) VALUES(@r,@t,@o,@s,gen_random_uuid(),@u,'1','pending');
                INSERT INTO public.restaurant_bills(tenant_id,outlet_id,request_id,session_id,currency,bill_number,operation_id,request_hash,calculation_version,policy_snapshot,receipt_snapshot,subtotal_minor,discount_minor,service_minor,taxable_minor,tax_minor,rounding_minor,total_minor,issued_by)
                VALUES(@t,@o,@r,@s,'INR','GUEST-1',gen_random_uuid(),repeat('0',64),'v1','{}','{}',0,0,0,0,0,0,0,@u);
                """, ("r", Guid.NewGuid()), ("t", tenant), ("o", outlet), ("s", session), ("u", owner));
            Assert.Contains("bill", (await guests.MenuAsync(token, ct))!.OrderingNote);
            // A price for the table's area comes before the outlet's own. A dish outside its serving times is not listed.
            await Sql("INSERT INTO public.area_menu_prices(tenant_id,outlet_id,area_id,menu_item_id,variant_id,price) SELECT @t,@o,id,@d,NULL,350 FROM public.dining_areas WHERE outlet_id=@o", ("t", tenant), ("o", outlet), ("d", paneer));
            await Sql("INSERT INTO public.area_menu_prices(tenant_id,outlet_id,area_id,menu_item_id,variant_id,price) SELECT @t,@o,id,@d,@v,210 FROM public.dining_areas WHERE outlet_id=@o", ("t", tenant), ("o", outlet), ("d", pizza), ("v", small));
            var priced = (await guests.MenuAsync(token, ct))!.Categories.SelectMany(group => group.Items).ToDictionary(dish => dish.Id);
            Assert.Equal((350m, 210m), (priced[paneer].Price, priced[pizza].Variants.Single(size => size.Id == small).Price));
            var neverOn = (Guid)(await Sql("INSERT INTO public.timed_menus(tenant_id,name,days,starts_at,ends_at) SELECT id,@n,ARRAY[(EXTRACT(dow FROM now() AT TIME ZONE timezone)::int+3)%7]::smallint[],'10:00','11:00' FROM public.tenants WHERE id=@t RETURNING id", ("t", tenant), ("n", outlet.ToString())))!;
            await Sql("INSERT INTO public.timed_menu_items(timed_menu_id,menu_item_id,tenant_id) VALUES(@m,@d,@t)", ("m", neverOn), ("d", pizza), ("t", tenant));
            Assert.DoesNotContain((await guests.MenuAsync(token, ct))!.Categories.SelectMany(group => group.Items), dish => dish.Id == pizza);
            await Sql("DELETE FROM public.timed_menus WHERE id=@m", ("m", neverOn));
            var billed = await guests.PlaceAsync(token, firstPhone, Paneer(), ct);
            Assert.Equal(409, billed.StatusCode);
            Assert.Contains("bill", billed.Error);
            // A retry of an order saved before the bill still gets its answer.
            Assert.Equal(200, (await guests.PlaceAsync(token, firstPhone, joined, ct)).StatusCode);

            await Sql("UPDATE public.live_dining_tables SET status='cleaning' WHERE table_id=@d", ("d", table));
            Assert.Contains("cleaned", (await guests.PlaceAsync(token, firstPhone, Paneer(), ct)).Error);

            // A replaced code stops new orders at once, but the guest can still follow one already sent.
            await codes.ReplaceCodeAsync(tenant, outlet, table, owner, ct);
            Assert.Null(await guests.MenuAsync(token, ct));
            Assert.Equal(404, (await guests.PlaceAsync(token, firstPhone, Paneer(), ct)).StatusCode);
            Assert.Equal(joined.RequestId, Assert.Single(await guests.OrdersAsync(token, firstPhone, ct)).Id);
        }
        finally
        {
            // The database never lets a bill go, so the billed visit, its table and its outlet stay behind.
            await using var cleanup = new NpgsqlCommand("""
                DELETE FROM public.guest_order_requests WHERE outlet_id=@o;
                DELETE FROM public.outlet_qr_settings WHERE outlet_id=@o;
                DELETE FROM public.dining_table_qr_codes WHERE outlet_id=@o;
                DELETE FROM public.dining_session_table_assignments WHERE outlet_id=@o;
                DELETE FROM public.menu_items WHERE category_id=@c;
                DELETE FROM public.menu_categories WHERE id=@c;
                """, db);
            cleanup.Parameters.AddWithValue("o", outlet);
            cleanup.Parameters.AddWithValue("c", category);
            await cleanup.ExecuteNonQueryAsync(CancellationToken.None);
        }
    }
}
