using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

/// <summary>Staff handling guest orders on a disposable database: accepting reaches the kitchen once, and a refusal leaves nothing behind.</summary>
public sealed class GuestOrderDeskIntegrationTests
{
    [OrderDisposableFact]
    public async Task StaffAcceptGuestOrdersOnceOrDeclineThemWithAReason()
    {
        var connection = Environment.GetEnvironmentVariable("HOS_ORDER_TEST_CONNECTION")
            ?? throw new InvalidOperationException("Set disposable test connection.");
        var tenant = Guid.Parse(Environment.GetEnvironmentVariable("HOS_ORDER_TEST_TENANT")!);
        var owner = Guid.Parse(Environment.GetEnvironmentVariable("HOS_ORDER_TEST_OWNER")!);
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["ConnectionStrings:DefaultConnection"] = AppLogin.For(connection) }).Build();
        var codes = new TableQrRepository(configuration);
        var guests = new GuestOrderRepository(configuration);
        IGuestOrderDeskRepository desk = new OrderRepository(configuration);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(90));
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
        Guid outlet = Guid.NewGuid(), area = Guid.NewGuid(), category = Guid.NewGuid(), station = Guid.NewGuid(), naan = Guid.NewGuid(), dal = Guid.NewGuid();
        Guid seven = Guid.NewGuid(), eight = Guid.NewGuid(), nine = Guid.NewGuid(), manager = Guid.NewGuid(), viewer = Guid.NewGuid();
        var phone = new string('c', 64);
        var tokens = new Dictionary<Guid, string>();

        async Task<Guid> Order(Guid table, params (Guid Dish, int Quantity, string? Note)[] dishes)
        {
            var id = Guid.NewGuid();
            var placed = await guests.PlaceAsync(tokens[table], phone, new(id, dishes.Select(d => new GuestOrderLine(d.Dish, null, [], d.Quantity, d.Note)).ToArray(),
                dishes.Sum(d => d.Quantity * (d.Dish == naan ? 60m : 240m))), ct);
            Assert.True(placed.StatusCode == 201, placed.Error);
            return id;
        }
        Task<GuestDecisionResult> Accept(Guid order, Guid? staff = null, bool print = false) => desk.AcceptAsync(tenant, outlet, staff ?? owner, order, print, ct);
        async Task<WaitingGuestOrder> Waiting(Guid order) => (await desk.WaitingAsync(tenant, outlet, owner, ct)).Orders.Single(row => row.Id == order);
        async Task<string> GuestSees(Guid table, Guid order) => (await guests.OrdersAsync(tokens[table], phone, ct)).Single(row => row.Id == order).Status;
        async Task<long> Count(string table) => (long)(await Sql($"SELECT count(*) FROM public.{table} WHERE outlet_id=@o", ("o", outlet)))!;

        try
        {
            await Sql("""
                INSERT INTO public.outlets(id,tenant_id,name) VALUES(@o,@t,'Guest desk fixture');
                INSERT INTO public.dining_areas(id,outlet_id,name) VALUES(@a,@o,'Hall');
                INSERT INTO public.dining_tables(id,outlet_id,area_id,label,seats) VALUES(@seven,@o,@a,'7',4),(@eight,@o,@a,'8',4),(@nine,@o,@a,'9',4);
                INSERT INTO public.menu_categories(id,tenant_id,name,slug) VALUES(@c,@t,'Desk mains',@slug);
                INSERT INTO public.kitchen_stations(id,tenant_id,outlet_id,name) VALUES(@k,@t,@o,'Tandoor');
                INSERT INTO public.menu_items(id,tenant_id,category_id,station_id,name,base_price) VALUES(@naan,@t,@c,@k,'Naan',60),(@dal,@t,@c,@k,'Dal',240);
                INSERT INTO auth.users(id,email) VALUES(@w,@w::text || '@example.invalid'),(@v,@v::text || '@example.invalid');
                INSERT INTO public.tenant_members(tenant_id,user_id,role) VALUES(@t,@w,'manager'),(@t,@v,'viewer');
                INSERT INTO public.staff_outlet_assignments(tenant_id,member_id,outlet_id) SELECT @t,id,@o FROM public.tenant_members WHERE user_id IN (@w,@v);
                """,
                ("o", outlet), ("t", tenant), ("a", area), ("seven", seven), ("eight", eight), ("nine", nine), ("c", category), ("slug", "desk-" + category.ToString("N")[..8]),
                ("k", station), ("naan", naan), ("dal", dal), ("w", manager), ("v", viewer));
            await codes.CreateMissingCodesAsync(tenant, outlet, owner, ct);
            Assert.False((await desk.WaitingAsync(tenant, outlet, owner, ct)).Enabled);
            await codes.SetEnabledAsync(tenant, outlet, owner, true, ct);
            foreach (var code in (await codes.GetAsync(tenant, outlet, ct)).Codes) tokens[code.TableId] = code.Token;

            // A free table: two staff members tap Accept together. The table opens and the kitchen gets one ticket.
            var first = await Order(seven, (naan, 2, "Less spicy"), (dal, 1, null));
            var shown = await Waiting(first);
            Assert.Equal(("7", null, 360m, null), (shown.TableLabel, shown.SessionId, shown.Subtotal, shown.Problem));
            Assert.Equal(["Naan", "Dal"], shown.Lines.Select(line => line.ItemName));
            var both = await Task.WhenAll(Accept(first, print: true), Accept(first, manager, print: true));
            Assert.Equal([200, 201], both.Select(result => result.StatusCode).Order());
            var visit = both[0].SessionId!.Value;
            Assert.Equal(visit, both[1].SessionId);
            Assert.Equal((1L, 1L, 1L), (await Count("restaurant_orders"), await Count("restaurant_kot_tickets"), await Count("restaurant_kot_print_jobs")));
            Assert.Equal("occupied", await Sql("SELECT status FROM public.live_dining_tables WHERE table_id=@d", ("d", seven)));
            Assert.Equal("Less spicy", await Sql("SELECT notes FROM public.restaurant_order_items WHERE order_id=@r AND menu_item_id=@n", ("r", first), ("n", naan)));
            Assert.Equal("accepted", await GuestSees(seven, first));

            // The kitchen screen and the slip say it came from a table code. A round staff type in does not.
            var kitchen = new KotRepository(configuration);
            async Task<bool> MarkedInKitchen(Guid order) => Assert.IsType<KotDetail>((await kitchen.DetailAsync(tenant, outlet, owner,
                (Guid)(await Sql("SELECT id FROM public.restaurant_kot_tickets WHERE order_id=@r", ("r", order)))!, ct)).Data).GuestQr;
            Assert.True(await MarkedInKitchen(first));
            Assert.True(Assert.Single((await new KotPrintRepository(configuration).QueueAsync(tenant, outlet, owner, 10, ct)).Slips!).GuestQr);
            var typed = Guid.NewGuid();
            var typedRound = await ((IDiningTicketRepository)desk).SendRoundAsync(tenant, outlet, owner, visit,
                new(typed, [new(Guid.NewGuid(), dal, null, [], 1, null)], 240m, false), ct);
            Assert.True(typedRound.StatusCode == 201, typedRound.Error);
            Assert.False(await MarkedInKitchen(typed));
            Assert.Empty((await desk.WaitingAsync(tenant, outlet, owner, ct)).Orders);
            Assert.Equal("already_accepted", (await desk.DeclineAsync(tenant, outlet, owner, first, "Too late", ct)).Code);

            // The next order joins the same visit, and follows it when staff move the guests to another table.
            var second = await Order(seven, (naan, 1, null));
            Assert.Equal(visit, (await Waiting(second)).SessionId);
            await Sql("UPDATE public.dining_session_table_assignments SET released_at=now(),released_by=@u WHERE session_id=@s", ("s", visit), ("u", owner));
            await Sql("INSERT INTO public.live_dining_tables(table_id,tenant_id,outlet_id,status) VALUES(@d,@t,@o,'occupied')", ("d", eight), ("t", tenant), ("o", outlet));
            await Sql("INSERT INTO public.dining_session_table_assignments(session_id,table_id,tenant_id,outlet_id,assigned_by) VALUES(@s,@d,@t,@o,@u)",
                ("s", visit), ("d", eight), ("t", tenant), ("o", outlet), ("u", owner));
            await Sql("UPDATE public.live_dining_tables SET status='available' WHERE table_id=@d", ("d", seven));
            Assert.Equal("8", (await Waiting(second)).TableLabel);
            var joined = await Accept(second);
            Assert.Equal((201, visit), (joined.StatusCode, joined.SessionId!.Value));

            // A price change after the guest ordered refuses the order and leaves the free table closed.
            var stale = await Order(nine, (naan, 1, null));
            await Sql("UPDATE public.menu_items SET base_price=70 WHERE id=@n", ("n", naan));
            var changed = await Accept(stale);
            Assert.Equal((409, "price_changed"), (changed.StatusCode, changed.Code));
            Assert.Equal(0L, await Sql("SELECT count(*) FROM public.dining_sessions WHERE table_id=@d", ("d", nine)));
            await Sql("UPDATE public.menu_items SET base_price=60,is_available=false WHERE id=@n", ("n", naan));
            Assert.Equal("item_unavailable", (await Accept(stale)).Code);
            await Sql("UPDATE public.menu_items SET is_available=true WHERE id=@n", ("n", naan));
            Assert.Equal(3L, await Count("restaurant_orders"));

            // Declining tells the guest why. It cannot be accepted afterwards.
            Assert.Equal(200, (await desk.DeclineAsync(tenant, outlet, manager, stale, "Naan is sold out", ct)).StatusCode);
            Assert.Equal(200, (await desk.DeclineAsync(tenant, outlet, owner, stale, "Again", ct)).StatusCode);
            Assert.Equal("Naan is sold out", (await guests.OrdersAsync(tokens[nine], phone, ct)).Single().DeclineReason);
            Assert.Equal("already_declined", (await Accept(stale)).Code);

            // A table waiting to be cleaned, an expired order, and a visit that came and went cannot be accepted.
            var uncleaned = await Order(nine, (dal, 1, null));
            await Sql("INSERT INTO public.live_dining_tables(table_id,tenant_id,outlet_id,status) VALUES(@d,@t,@o,'cleaning') ON CONFLICT(table_id) DO UPDATE SET status='cleaning'",
                ("d", nine), ("t", tenant), ("o", outlet));
            Assert.Equal("table_unavailable", (await Accept(uncleaned)).Code);
            await Sql("UPDATE public.live_dining_tables SET status='available' WHERE table_id=@d", ("d", nine));
            Assert.Null((await Waiting(uncleaned)).Problem);
            await Sql("INSERT INTO public.dining_sessions(tenant_id,outlet_id,table_id,guest_count,opened_by,opened_at,closed_at,closed_by) VALUES(@t,@o,@d,2,@u,now(),now()+interval '1 second',@u)",
                ("t", tenant), ("o", outlet), ("d", nine), ("u", owner));
            Assert.Contains("ended", (await Waiting(uncleaned)).Problem);
            Assert.Equal("visit_ended", (await Accept(uncleaned)).Code);
            await Sql("UPDATE public.guest_order_requests SET created_at=now()-interval '31 minutes',expires_at=now()-interval '1 minute' WHERE id=@r", ("r", uncleaned));
            Assert.Equal("expired", (await Accept(uncleaned)).Code);
            Assert.Equal("expired", (await desk.DeclineAsync(tenant, outlet, owner, uncleaned, "Late", ct)).Code);
            Assert.Empty((await desk.WaitingAsync(tenant, outlet, owner, ct)).Orders);

            // Once a visit is being billed, or has closed, its waiting orders can only be declined.
            var late = await Order(eight, (dal, 1, null));
            await Sql("UPDATE public.restaurant_orders SET status='completed' WHERE id=@r", ("r", second));
            Assert.Contains("bill", (await Waiting(late)).Problem);
            Assert.Equal("bill_issued", (await Accept(late)).Code);
            await Sql("UPDATE public.dining_sessions SET closed_at=now(),closed_by=@u WHERE id=@s", ("s", visit), ("u", owner));
            Assert.Equal("visit_ended", (await Accept(late)).Code);
            Assert.Equal("waiting", await GuestSees(eight, late));

            // Only staff who may order and use the kitchen decide.
            await Assert.ThrowsAsync<LiveDiningAccessException>(() => Accept(late, viewer));
            await Assert.ThrowsAsync<LiveDiningAccessException>(() => desk.DeclineAsync(tenant, outlet, viewer, late, "No", ct));
            await Assert.ThrowsAsync<LiveDiningAccessException>(() => desk.WaitingAsync(tenant, outlet, viewer, ct));
            Assert.Equal(404, (await Accept(Guid.NewGuid())).StatusCode);
            Assert.Equal((3L, 3L), (await Count("restaurant_orders"), await Count("restaurant_kot_tickets")));
        }
        finally
        {
            await using var cleanup = new NpgsqlCommand("""
                DELETE FROM public.guest_order_requests WHERE outlet_id=@o;
                DELETE FROM public.outlet_qr_settings WHERE outlet_id=@o;
                DELETE FROM public.dining_table_qr_codes WHERE outlet_id=@o;
                DELETE FROM public.restaurant_kot_print_jobs WHERE outlet_id=@o;
                DELETE FROM public.restaurant_kot_events WHERE outlet_id=@o;
                DELETE FROM public.restaurant_kot_lines WHERE outlet_id=@o;
                DELETE FROM public.restaurant_kot_tickets WHERE outlet_id=@o;
                DELETE FROM public.restaurant_order_events WHERE outlet_id=@o;
                DELETE FROM public.restaurant_order_items WHERE outlet_id=@o;
                DELETE FROM public.restaurant_orders WHERE outlet_id=@o;
                DELETE FROM public.dining_session_table_assignments WHERE outlet_id=@o;
                DELETE FROM public.dining_sessions WHERE outlet_id=@o;
                DELETE FROM public.live_dining_tables WHERE outlet_id=@o;
                DELETE FROM public.menu_items WHERE category_id=@c;
                DELETE FROM public.kitchen_stations WHERE outlet_id=@o;
                DELETE FROM public.menu_categories WHERE id=@c;
                DELETE FROM public.staff_outlet_assignments WHERE outlet_id=@o;
                DELETE FROM public.outlets WHERE id=@o;
                DELETE FROM public.tenant_members WHERE user_id IN (@w,@v);
                DELETE FROM auth.users WHERE id IN (@w,@v);
                """, db);
            foreach (var (name, value) in new[] { ("o", outlet), ("c", category), ("w", manager), ("v", viewer) }) cleanup.Parameters.AddWithValue(name, value);
            await cleanup.ExecuteNonQueryAsync(CancellationToken.None);
        }
    }
}
