using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

/// <summary>Open items: custom name and price, chosen kitchen station, bill and sales reports.</summary>
public sealed class OpenItemsIntegrationTests
{
    [OrderDisposableFact]
    public async Task OpenItemSendsToTheChosenStationAndAppearsInSales()
    {
        var connection = Environment.GetEnvironmentVariable("HOS_ORDER_TEST_CONNECTION")
            ?? throw new InvalidOperationException("Set disposable test connection.");
        var tenant = Guid.Parse(Environment.GetEnvironmentVariable("HOS_ORDER_TEST_TENANT")!);
        var owner = Guid.Parse(Environment.GetEnvironmentVariable("HOS_ORDER_TEST_OWNER")!);
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["ConnectionStrings:DefaultConnection"] = AppLogin.For(connection)
        }).Build();
        var dining = new LiveDiningRepository(config);
        IDiningTicketRepository tickets = new OrderRepository(config);
        var reports = new SalesReportsRepository(config);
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
        if (await Sql("SELECT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='restaurant_order_items' AND column_name='is_open_item')") is not true)
            return;

        var outlet = Guid.NewGuid();
        var station = Guid.NewGuid();
        var otherStation = Guid.NewGuid();
        try
        {
            await Sql("INSERT INTO public.outlets(id,tenant_id,name) VALUES(@o,@t,'Open item fixture')", ("o", outlet), ("t", tenant));
            var area = (Guid)(await Sql("INSERT INTO public.dining_areas(outlet_id,name) VALUES(@o,'Main') RETURNING id", ("o", outlet)))!;
            var table = (Guid)(await Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(@o,@a,'O1',4) RETURNING id", ("o", outlet), ("a", area)))!;
            await Sql("INSERT INTO public.kitchen_stations(id,tenant_id,outlet_id,name) VALUES(@a,@t,@o,'Tandoor'),(@b,@t,@o,'Bar')",
                ("a", station), ("b", otherStation), ("t", tenant), ("o", outlet));
            Assert.Equal(204, (await dining.ChangeAsync(tenant, outlet, owner, table, LiveTableAction.Open, 0, 2, ct)).StatusCode);
            var session = (await dining.ReadAsync(tenant, outlet, owner, ct)).Single(x => x.TableId == table).SessionId!.Value;

            var lineId = Guid.NewGuid();
            var roundId = Guid.NewGuid();
            var sent = await tickets.SendRoundAsync(tenant, outlet, owner, session, new(
                roundId,
                [new(lineId, Guid.Empty, null, [], 2, null, 180m, "Chef special", station)],
                360m, false), ct);
            Assert.Equal(201, sent.StatusCode);
            var round = Assert.Single(sent.Ticket!.Rounds);
            Assert.Equal("Chef special", Assert.Single(round.Lines).ItemName);
            Assert.Equal(360m, round.Lines[0].LineTotal);
            Assert.Equal(station, Assert.Single(round.KitchenTickets).StationId);
            Assert.Equal("Tandoor", round.KitchenTickets[0].StationName);

            var kitchen = Assert.IsType<KotDetail>((await new KotRepository(config).DetailAsync(tenant, outlet, owner, round.KitchenTickets[0].Id, ct)).Data);
            Assert.Contains(kitchen.Lines, l => l.ItemName == "Chef special" && l.Quantity == 2);

            Assert.Equal("no_station", (await tickets.SendRoundAsync(tenant, outlet, owner, session, new(
                Guid.NewGuid(),
                [new(Guid.NewGuid(), Guid.Empty, null, [], 1, null, 50m, "No station", Guid.NewGuid())],
                50m, false), ct)).Code);

            var waiterUser = Guid.NewGuid();
            await Sql("INSERT INTO auth.users(id,email) VALUES(@u,@e)", ("u", waiterUser), ("e", waiterUser + "@example.invalid"));
            var waiterMember = (Guid)(await Sql("INSERT INTO public.tenant_members(tenant_id,user_id,role) VALUES(@t,@u,'waiter') RETURNING id",
                ("t", tenant), ("u", waiterUser)))!;
            await Sql("INSERT INTO public.staff_outlet_assignments(tenant_id,member_id,outlet_id) VALUES(@t,@m,@o)",
                ("t", tenant), ("m", waiterMember), ("o", outlet));
            await Sql("INSERT INTO public.tenant_permission_overrides(member_id,permission_key,allowed) VALUES(@m,'orders:open_item',false)",
                ("m", waiterMember));
            await Assert.ThrowsAsync<LiveDiningAccessException>(() => tickets.SendRoundAsync(tenant, outlet, waiterUser, session, new(
                Guid.NewGuid(),
                [new(Guid.NewGuid(), Guid.Empty, null, [], 1, null, 90m, "Blocked item", station)],
                90m, false), ct));

            var bill = Guid.NewGuid();
            var issued = new DateTimeOffset(2026, 12, 22, 12, 0, 0, TimeSpan.FromMinutes(330)).ToUniversalTime();
            await Sql("""
                INSERT INTO public.restaurant_bills(id,tenant_id,outlet_id,order_id,order_version,currency,bill_number,operation_id,request_hash,calculation_version,policy_snapshot,receipt_snapshot,subtotal_minor,discount_minor,service_minor,taxable_minor,tax_minor,rounding_minor,total_minor,status,version,issued_by,issued_at)
                VALUES(@b,@t,@o,@r,1,'INR',@n,@op,repeat('a',64),'legacy','{}','{}',36000,0,0,36000,1800,0,37800,'paid',1,@u,@issued)
                """, ("b", bill), ("t", tenant), ("o", outlet), ("r", roundId), ("n", "OPN-" + bill.ToString("N")[..8]),
                ("op", Guid.NewGuid()), ("u", owner), ("issued", issued));
            var billLine = (Guid)(await Sql("""
                INSERT INTO public.restaurant_bill_lines(bill_id,order_id,order_item_id,tenant_id,outlet_id,item_name,modifiers,quantity,unit_minor,modifier_minor,gross_minor,item_discount_minor,bill_discount_minor,bill_discount_eligible,service_minor,taxable_minor,tax_minor,total_minor,price_mode,treatment)
                VALUES(@b,@r,@i,@t,@o,'Chef special','[]',2,18000,0,36000,0,0,true,0,36000,1800,37800,'exclusive','intra_state') RETURNING id
                """, ("b", bill), ("r", roundId), ("i", lineId), ("t", tenant), ("o", outlet)))!;
            await Sql("""
                INSERT INTO public.restaurant_bill_tax_components(bill_line_id,bill_id,tenant_id,outlet_id,code,rate_bps,amount_minor)
                VALUES(@l,@b,@t,@o,'CGST',250,900),(@l,@b,@t,@o,'SGST',250,900)
                """, ("b", bill), ("l", billLine), ("t", tenant), ("o", outlet));
            var payOp = Guid.NewGuid();
            await Sql("""
                INSERT INTO public.restaurant_bill_events(bill_id,tenant_id,outlet_id,version,event_type,actor_id,operation_id)
                VALUES(@b,@t,@o,1,'payment_recorded',@u,@op)
                """, ("b", bill), ("t", tenant), ("o", outlet), ("u", owner), ("op", payOp));
            await Sql("""
                INSERT INTO public.restaurant_bill_payments(bill_id,tenant_id,outlet_id,operation_id,request_hash,method,amount_minor,recorded_by,cash_tendered_minor,cash_change_minor,resulting_bill_version,remaining_minor)
                VALUES(@b,@t,@o,@op,repeat('b',64),'cash',37800,@u,37800,0,1,0)
                """, ("b", bill), ("t", tenant), ("o", outlet), ("op", payOp), ("u", owner));

            var report = await reports.ReadAsync(tenant, outlet, owner, new DateOnly(2026, 12, 22), new DateOnly(2026, 12, 22), ct);
            Assert.True(report.StatusCode == 200, report.Error ?? report.StatusCode.ToString());
            Assert.Contains(report.Report!.Items, i => i.Name == "Chef special" && i.Quantity == 2 && i.AmountMinor == 37_800);
            Assert.Contains(report.Report.Categories, c => c.Name == "Open items" && c.AmountMinor == 37_800);
            Assert.Equal(37_800, report.Report.SettledBillTotalMinor);
        }
        finally
        {
            async Task Try(string sql, params (string, object)[] args)
            {
                try { await Sql(sql, args); } catch (PostgresException) { }
            }
            await Try("DELETE FROM public.restaurant_bill_payments WHERE outlet_id=@o", ("o", outlet));
            await Try("DELETE FROM public.restaurant_bill_events WHERE outlet_id=@o", ("o", outlet));
            await Try("DELETE FROM public.restaurant_bill_tax_components WHERE outlet_id=@o", ("o", outlet));
            await Try("DELETE FROM public.restaurant_bill_lines WHERE outlet_id=@o", ("o", outlet));
            await Try("DELETE FROM public.restaurant_bill_orders WHERE outlet_id=@o", ("o", outlet));
            await Try("DELETE FROM public.restaurant_bills WHERE outlet_id=@o", ("o", outlet));
            await Try("DELETE FROM public.restaurant_kot_print_jobs WHERE outlet_id=@o", ("o", outlet));
            await Try("DELETE FROM public.restaurant_kot_events WHERE outlet_id=@o", ("o", outlet));
            await Try("DELETE FROM public.restaurant_kot_lines WHERE outlet_id=@o", ("o", outlet));
            await Try("DELETE FROM public.restaurant_kot_tickets WHERE outlet_id=@o", ("o", outlet));
            await Try("DELETE FROM public.restaurant_order_events WHERE outlet_id=@o", ("o", outlet));
            await Try("DELETE FROM public.restaurant_order_items WHERE outlet_id=@o", ("o", outlet));
            await Try("DELETE FROM public.restaurant_orders WHERE outlet_id=@o", ("o", outlet));
            await Try("DELETE FROM public.dining_session_table_assignments WHERE outlet_id=@o", ("o", outlet));
            await Try("DELETE FROM public.dining_sessions WHERE outlet_id=@o", ("o", outlet));
            await Try("DELETE FROM public.live_dining_tables WHERE outlet_id=@o", ("o", outlet));
            await Try("DELETE FROM public.kitchen_stations WHERE outlet_id=@o", ("o", outlet));
            await Try("DELETE FROM public.staff_outlet_assignments WHERE outlet_id=@o", ("o", outlet));
            await Try("DELETE FROM public.tenant_permission_overrides WHERE member_id IN (SELECT id FROM public.tenant_members WHERE tenant_id=@t AND user_id IN (SELECT id FROM auth.users WHERE email LIKE '%@example.invalid'))", ("t", tenant));
            await Try("DELETE FROM public.dining_tables WHERE outlet_id=@o", ("o", outlet));
            await Try("DELETE FROM public.dining_areas WHERE outlet_id=@o", ("o", outlet));
            await Try("DELETE FROM public.outlets WHERE id=@o", ("o", outlet));
        }
    }
}
