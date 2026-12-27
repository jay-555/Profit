using HospitalityOS.Application.Abstractions.Notifications;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

/// <summary>Alerts on a disposable database: written with the change they are about, cleared when it is dealt with, and shown to the right people.</summary>
public sealed class NotificationIntegrationTests
{
    [OrderDisposableFact]
    public async Task AlertsFollowAnOrderFromTheGuestToTheTable()
    {
        var connection = Environment.GetEnvironmentVariable("HOS_ORDER_TEST_CONNECTION")
            ?? throw new InvalidOperationException("Set disposable test connection.");
        var tenant = Guid.Parse(Environment.GetEnvironmentVariable("HOS_ORDER_TEST_TENANT")!);
        var owner = Guid.Parse(Environment.GetEnvironmentVariable("HOS_ORDER_TEST_OWNER")!);
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["ConnectionStrings:DefaultConnection"] = AppLogin.For(connection) }).Build();
        var codes = new TableQrRepository(configuration);
        var guests = new GuestOrderRepository(configuration);
        IGuestOrderDeskRepository desk = new OrderRepository(configuration);
        await using var factory = new NpgsqlDbConnectionFactory(configuration);
        INotificationRepository notifications = new NotificationRepository(factory);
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

            var kitchen = new KotRepository(configuration);
            IReadOnlyCollection<string> everything = Permissions.All;
            async Task<NotificationFeed> Feed(Guid user, IReadOnlyCollection<string>? granted = null)
            {
                var feed = await notifications.FeedAsync(tenant, outlet, user, granted ?? everything, ct);
                Assert.True(feed.Available);
                return feed;
            }
            async Task<NotificationItem> Alert(Guid user, string kind) => Assert.Single((await Feed(user)).Items, item => item.Kind == kind);

            var order = await Order(seven, (naan, 2, null));
            var guest = await Alert(owner, "guest_order.new");
            Assert.Equal(("New QR order · Table 7", "critical", false, false),
                (guest.Title, guest.Priority, guest.Read, guest.Resolved));
            // Someone who only reads orders is not asked to accept them.
            Assert.Empty((await Feed(viewer, [Permissions.OrdersRead, Permissions.TablesRead])).Items);
            var first = await notifications.RecentChangesAsync(ct);
            Assert.Contains(first, change => change.Outlet == outlet && change.LatestId >= guest.Id);

            // Nobody answers for longer than the wait: managers are reminded once, however often it is checked.
            await Sql("UPDATE hospitality_private.notification SET created_at=now()-interval '4 minutes' WHERE outlet_id=@o", ("o", outlet));
            var minutes = (int n) => TimeSpan.FromMinutes(n);
            await notifications.RaiseOverdueAsync(minutes(3), minutes(20), minutes(5), ct);
            await notifications.RaiseOverdueAsync(minutes(3), minutes(20), minutes(5), ct);
            Assert.StartsWith("Still waiting: New QR order", (await Alert(owner, "guest_order.overdue")).Title);

            // Accepting clears both on every screen and rings the kitchen. The person who accepted is not rung.
            Assert.Equal(201, (await Accept(order)).StatusCode);
            Assert.True((await Alert(manager, "guest_order.new")).Resolved);
            Assert.True((await Alert(manager, "guest_order.overdue")).Resolved);
            var fresh = await Alert(manager, "kitchen.new_ticket");
            Assert.Equal(("New kitchen ticket · Table 7", "2 × Naan · Tandoor", false), (fresh.Title, fresh.Body, fresh.Resolved));
            Assert.DoesNotContain((await Feed(owner)).Items, item => item.Kind == "kitchen.new_ticket");

            var ticket = (Guid)(await Sql("SELECT id FROM public.restaurant_kot_tickets WHERE order_id=@r", ("r", order)))!;
            await Sql("UPDATE public.restaurant_kot_tickets SET created_at=now()-interval '25 minutes' WHERE id=@k", ("k", ticket));
            await notifications.RaiseOverdueAsync(minutes(3), minutes(20), minutes(5), ct);
            Assert.False((await Alert(manager, "kitchen.delayed")).Resolved);

            Assert.Equal(200, (await kitchen.TransitionAsync(tenant, outlet, manager, ticket, 0, "start", ct)).StatusCode);
            Assert.True((await Alert(manager, "kitchen.new_ticket")).Resolved);
            Assert.Equal(200, (await kitchen.TransitionAsync(tenant, outlet, manager, ticket, 1, "ready", ct)).StatusCode);
            Assert.True((await Alert(manager, "kitchen.delayed")).Resolved);
            var ready = await Alert(owner, "kitchen.ready");
            Assert.Equal(("Ready to serve · Table 7", false), (ready.Title, ready.Resolved));

            // Reading it silences it for that person only.
            await notifications.MarkReadAsync(tenant, outlet, owner, [ready.Id], ct);
            Assert.True((await Alert(owner, "kitchen.ready")).Read);
            Assert.False((await Alert(viewer, "kitchen.ready")).Read);
            // An id from another outlet is left alone.
            await notifications.MarkReadAsync(tenant, Guid.NewGuid(), viewer, [ready.Id], ct);
            Assert.False((await Alert(viewer, "kitchen.ready")).Read);

            await Sql("UPDATE hospitality_private.notification SET created_at=now()-interval '6 minutes' WHERE outlet_id=@o AND kind='kitchen.ready'", ("o", outlet));
            await notifications.RaiseOverdueAsync(minutes(3), minutes(20), minutes(5), ct);
            Assert.Equal("Not served yet · Table 7", (await Alert(owner, "kitchen.unserved")).Title);
            Assert.Equal(200, (await kitchen.TransitionAsync(tenant, outlet, owner, ticket, 2, "serve", ct)).StatusCode);
            Assert.All((await Feed(viewer)).Items.Where(item => item.Kind.StartsWith("kitchen.")), item => Assert.True(item.Resolved));

            // Choices are kept for each person, and odd values are brought into range.
            Assert.True(await notifications.SaveSettingsAsync(tenant, owner,
                new(250, true, new Dictionary<string, NotificationGroupSetting> { ["kitchen"] = new(false, true), ["nonsense"] = new() }), ct));
            var saved = (await Feed(owner)).Settings;
            Assert.Equal((100, true, false), (saved.Volume, saved.Muted, saved.Groups!["kitchen"].Sound));
            Assert.False(saved.Groups.ContainsKey("nonsense"));
            Assert.Equal(80, (await Feed(viewer)).Settings.Volume);
        }
        finally
        {
            await using var cleanup = new NpgsqlCommand("""
                DELETE FROM hospitality_private.notification WHERE outlet_id=@o;
                DELETE FROM hospitality_private.notification_preference WHERE user_id IN (@owner,@w,@v);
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
            foreach (var (name, value) in new[] { ("o", outlet), ("c", category), ("w", manager), ("v", viewer), ("owner", owner) }) cleanup.Parameters.AddWithValue(name, value);
            await cleanup.ExecuteNonQueryAsync(CancellationToken.None);
        }
    }
}
