using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

/// <summary>Waiter assignment on a dining session, floor read, guest count, and sales by waiter.</summary>
public sealed class WaiterAssignmentIntegrationTests
{
    [OrderDisposableFact]
    public async Task WaiterAssignmentShowsOnTheFloorAndInSales()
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
        var tickets = new OrderRepository(config);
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
        if (await Sql("SELECT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='dining_sessions' AND column_name='waiter_member_id')") is not true)
            return;

        var outlet = Guid.NewGuid();
        var waiterUser = Guid.NewGuid();
        Guid? waiterMember = null;
        try
        {
            await Sql("INSERT INTO public.outlets(id,tenant_id,name) VALUES(@o,@t,'Waiter fixture')", ("o", outlet), ("t", tenant));
            var area = (Guid)(await Sql("INSERT INTO public.dining_areas(outlet_id,name) VALUES(@o,'Main') RETURNING id", ("o", outlet)))!;
            var table = (Guid)(await Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(@o,@a,'W1',4) RETURNING id", ("o", outlet), ("a", area)))!;
            await Sql("INSERT INTO auth.users(id,email) VALUES(@u,@e)", ("u", waiterUser), ("e", waiterUser + "@example.invalid"));
            await Sql("UPDATE public.profiles SET full_name='Meera' WHERE id=@u", ("u", waiterUser));
            waiterMember = (Guid)(await Sql("INSERT INTO public.tenant_members(tenant_id,user_id,role) VALUES(@t,@u,'waiter') RETURNING id",
                ("t", tenant), ("u", waiterUser)))!;
            await Sql("INSERT INTO public.staff_outlet_assignments(tenant_id,member_id,outlet_id) VALUES(@t,@m,@o)",
                ("t", tenant), ("m", waiterMember.Value), ("o", outlet));

            var listed = await tickets.ListWaitersAsync(tenant, outlet, owner, ct);
            Assert.Contains(listed, w => w.MemberId == waiterMember && w.Name == "Meera");

            Assert.Equal(204, (await dining.ChangeAsync(tenant, outlet, owner, table, LiveTableAction.Open, 0, 2, ct, waiterMemberId: waiterMember)).StatusCode);
            var floor = (await dining.ReadAsync(tenant, outlet, owner, ct)).Single(x => x.TableId == table);
            Assert.Equal(waiterMember, floor.WaiterMemberId);
            Assert.Equal("Meera", floor.WaiterName);
            Assert.Equal(2, floor.GuestCount);

            var session = floor.SessionId!.Value;
            Assert.Equal(200, (await tickets.SetGuestsAsync(tenant, outlet, owner, session, 3, ct)).StatusCode);
            Assert.Equal(3, (await dining.ReadAsync(tenant, outlet, owner, ct)).Single(x => x.TableId == table).GuestCount);

            var ownerMember = (Guid)(await Sql("SELECT id FROM public.tenant_members WHERE tenant_id=@t AND user_id=@u", ("t", tenant), ("u", owner)))!;
            var changed = await tickets.SetWaiterAsync(tenant, outlet, owner, session, ownerMember, ct);
            Assert.Equal(200, changed.StatusCode);
            Assert.Equal(ownerMember, changed.Ticket!.WaiterMemberId);

            Assert.Equal(400, (await tickets.SetWaiterAsync(tenant, outlet, owner, session, Guid.NewGuid(), ct)).StatusCode);

            var category = Guid.NewGuid();
            var station = Guid.NewGuid();
            var dish = Guid.NewGuid();
            var order = Guid.NewGuid();
            var item = Guid.NewGuid();
            var bill = Guid.NewGuid();
            await Sql("INSERT INTO public.menu_categories(id,tenant_id,name,slug) VALUES(@c,@t,'Waiter mains',@s)",
                ("c", category), ("t", tenant), ("s", "waiter-" + category.ToString("N")[..8]));
            await Sql("INSERT INTO public.kitchen_stations(id,tenant_id,outlet_id,name) VALUES(@a,@t,@o,'Waiter kitchen')",
                ("a", station), ("t", tenant), ("o", outlet));
            await Sql("INSERT INTO public.menu_items(id,tenant_id,category_id,station_id,name,base_price) VALUES(@i,@t,@c,@s,'Tea',100)",
                ("i", dish), ("t", tenant), ("c", category), ("s", station));
            await Sql("INSERT INTO public.restaurant_orders(id,tenant_id,outlet_id,session_id,status,created_by) VALUES(@r,@t,@o,@s,'confirmed',@u)",
                ("r", order), ("t", tenant), ("o", outlet), ("s", session), ("u", owner));
            await Sql("""
                INSERT INTO public.restaurant_order_items(id,order_id,tenant_id,outlet_id,menu_item_id,item_name,tax_category,unit_price,quantity)
                VALUES(@i,@r,@t,@o,@m,'Tea','food',100.00,1)
                """, ("i", item), ("r", order), ("t", tenant), ("o", outlet), ("m", dish));
            var issued = new DateTimeOffset(2026, 12, 22, 12, 0, 0, TimeSpan.FromMinutes(330)).ToUniversalTime();
            await Sql("""
                INSERT INTO public.restaurant_bills(id,tenant_id,outlet_id,order_id,order_version,currency,bill_number,operation_id,request_hash,calculation_version,policy_snapshot,receipt_snapshot,subtotal_minor,discount_minor,service_minor,taxable_minor,tax_minor,rounding_minor,total_minor,status,version,issued_by,issued_at)
                VALUES(@b,@t,@o,@r,0,'INR',@n,@op,repeat('a',64),'legacy','{}','{}',10000,0,0,10000,500,0,10500,'paid',1,@u,@issued)
                """, ("b", bill), ("t", tenant), ("o", outlet), ("r", order), ("n", "WTR-" + bill.ToString("N")[..8]),
                ("op", Guid.NewGuid()), ("u", owner), ("issued", issued));
            var line = (Guid)(await Sql("""
                INSERT INTO public.restaurant_bill_lines(bill_id,order_id,order_item_id,tenant_id,outlet_id,item_name,modifiers,quantity,unit_minor,modifier_minor,gross_minor,item_discount_minor,bill_discount_minor,bill_discount_eligible,service_minor,taxable_minor,tax_minor,total_minor,price_mode,treatment)
                VALUES(@b,@r,@i,@t,@o,'Tea','[]',1,10000,0,10000,0,0,true,0,10000,500,10500,'exclusive','intra_state') RETURNING id
                """, ("b", bill), ("r", order), ("i", item), ("t", tenant), ("o", outlet)))!;
            await Sql("""
                INSERT INTO public.restaurant_bill_tax_components(bill_line_id,bill_id,tenant_id,outlet_id,code,rate_bps,amount_minor)
                VALUES(@l,@b,@t,@o,'CGST',250,250),(@l,@b,@t,@o,'SGST',250,250)
                """, ("b", bill), ("l", line), ("t", tenant), ("o", outlet));
            var payOp = Guid.NewGuid();
            await Sql("""
                INSERT INTO public.restaurant_bill_events(bill_id,tenant_id,outlet_id,version,event_type,actor_id,operation_id)
                VALUES(@b,@t,@o,1,'payment_recorded',@u,@op)
                """, ("b", bill), ("t", tenant), ("o", outlet), ("u", owner), ("op", payOp));
            await Sql("""
                INSERT INTO public.restaurant_bill_payments(bill_id,tenant_id,outlet_id,operation_id,request_hash,method,amount_minor,recorded_by,cash_tendered_minor,cash_change_minor,resulting_bill_version,remaining_minor)
                VALUES(@b,@t,@o,@op,repeat('b',64),'cash',10500,@u,10500,0,1,0)
                """, ("b", bill), ("t", tenant), ("o", outlet), ("op", payOp), ("u", owner));

            var report = await reports.ReadAsync(tenant, outlet, owner, new DateOnly(2026, 12, 22), new DateOnly(2026, 12, 22), ct);
            Assert.True(report.StatusCode == 200, report.Error ?? report.StatusCode.ToString());
            Assert.Contains(report.Report!.Waiters, w => w.AmountMinor == 10_500 && w.Count == 1);
            Assert.Equal(10_500, report.Report.Waiters.Sum(w => w.AmountMinor));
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
            await Try("DELETE FROM public.restaurant_order_items WHERE outlet_id=@o", ("o", outlet));
            await Try("DELETE FROM public.restaurant_orders WHERE outlet_id=@o", ("o", outlet));
            await Try("DELETE FROM public.dining_session_table_assignments WHERE outlet_id=@o", ("o", outlet));
            await Try("DELETE FROM public.dining_sessions WHERE outlet_id=@o", ("o", outlet));
            await Try("DELETE FROM public.live_dining_tables WHERE outlet_id=@o", ("o", outlet));
            await Try("DELETE FROM public.menu_items WHERE tenant_id=@t AND category_id IN (SELECT id FROM public.menu_categories WHERE slug LIKE 'waiter-%')", ("t", tenant));
            await Try("DELETE FROM public.kitchen_stations WHERE outlet_id=@o", ("o", outlet));
            await Try("DELETE FROM public.menu_categories WHERE tenant_id=@t AND slug LIKE 'waiter-%'", ("t", tenant));
            await Try("DELETE FROM public.staff_outlet_assignments WHERE outlet_id=@o", ("o", outlet));
            if (waiterMember is Guid member) await Try("DELETE FROM public.tenant_members WHERE id=@m", ("m", member));
            await Try("DELETE FROM public.dining_tables WHERE outlet_id=@o", ("o", outlet));
            await Try("DELETE FROM public.dining_areas WHERE outlet_id=@o", ("o", outlet));
            await Try("DELETE FROM public.outlets WHERE id=@o", ("o", outlet));
        }
    }
}
