using HospitalityOS.Application.Abstractions.Channels;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Infrastructure.Channels;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

/// <summary>Simulated Swiggy/Zomato queue: map, accept, kitchen, reject, ready, and channel sales.</summary>
public sealed class AggregatorOrdersIntegrationTests
{
    [OrderDisposableFact]
    public async Task SimulatedAggregatorOrderIsAcceptedMappedAndReported()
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
        var adapter = new SimulatedChannelAdapter(config);
        var channels = new ChannelOrderRepository(config, dining, tickets, adapter);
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
        if (await Sql("SELECT to_regclass('public.restaurant_channel_orders') IS NOT NULL") is not true)
            return;

        var outlet = Guid.NewGuid();
        var station = Guid.NewGuid();
        var category = Guid.NewGuid();
        var paneer = Guid.NewGuid();
        try
        {
            await Sql("INSERT INTO public.outlets(id,tenant_id,name) VALUES(@o,@t,'Aggregator fixture')", ("o", outlet), ("t", tenant));
            await Sql("INSERT INTO public.kitchen_stations(id,tenant_id,outlet_id,name) VALUES(@a,@t,@o,'Tandoor')",
                ("a", station), ("t", tenant), ("o", outlet));
            await Sql("INSERT INTO public.menu_categories(id,tenant_id,name,slug) VALUES(@c,@t,'Mains',@slug)",
                ("c", category), ("t", tenant), ("slug", "agg-" + category.ToString("N")[..8]));
            await Sql("INSERT INTO public.menu_items(id,tenant_id,category_id,station_id,name,short_code,base_price) VALUES(@i,@t,@c,@s,'Paneer','PN',125)",
                ("i", paneer), ("t", tenant), ("c", category), ("s", station));
            await Sql("UPDATE public.menu_items SET packing_charge=10 WHERE id=@i", ("i", paneer));

            var incoming = await channels.ReceiveAsync(tenant, outlet, owner, new(
                "swiggy", "SW-1001", "Riya Shah", "9876500101", "12 MG Road, Jaipur",
                [new("Paneer", "PN", 1, 125), new("Chef special", null, 1, 180)]), ct);
            Assert.Equal(201, incoming.StatusCode);
            Assert.Equal("swiggy", incoming.Order!.Channel);
            Assert.Equal("SW-1001", incoming.Order.ExternalOrderId);
            Assert.Equal(1, incoming.Order.UnmappedCount);
            Assert.Contains(incoming.Order.Items, i => i.ExternalName == "Paneer" && i.Mapped && i.MenuItemId == paneer);
            Assert.Contains(incoming.Order.Items, i => i.ExternalName == "Chef special" && !i.Mapped);

            var blocked = await channels.AcceptAsync(tenant, outlet, owner, incoming.Order.Id, ct);
            Assert.Equal(409, blocked.StatusCode);
            Assert.Equal("unmapped_items", blocked.Code);

            var unmapped = incoming.Order.Items.Single(i => !i.Mapped);
            var mapped = await channels.MapItemAsync(tenant, outlet, owner, incoming.Order.Id, unmapped.Id, paneer, ct);
            Assert.Equal(200, mapped.StatusCode);
            Assert.Equal(0, mapped.Order!.UnmappedCount);

            var accepted = await channels.AcceptAsync(tenant, outlet, owner, incoming.Order.Id, ct);
            Assert.Equal(200, accepted.StatusCode);
            Assert.Equal("accepted", accepted.Order!.Status);
            Assert.NotNull(accepted.Order.SessionId);
            Assert.Equal("swiggy", await Sql("SELECT channel FROM public.dining_sessions WHERE id=@s", ("s", accepted.Order.SessionId!)));
            Assert.Equal("SW-1001", await Sql("SELECT external_order_id FROM public.dining_sessions WHERE id=@s", ("s", accepted.Order.SessionId!)));
            Assert.Equal(2, Convert.ToInt32(await Sql("SELECT COUNT(*) FROM public.restaurant_order_items WHERE outlet_id=@o", ("o", outlet))));
            Assert.Equal(1, Convert.ToInt32(await Sql("SELECT COUNT(*) FROM public.restaurant_kot_tickets WHERE outlet_id=@o", ("o", outlet))));
            // Swiggy collects its own packing charge.
            Assert.Equal(0, Convert.ToInt32(await Sql("SELECT COUNT(*) FROM public.restaurant_order_item_modifiers WHERE outlet_id=@o", ("o", outlet))));
            Assert.Equal(1, Convert.ToInt32(await Sql("SELECT COUNT(*) FROM public.restaurant_channel_sync_log WHERE channel_order_id=@id AND action='accept' AND succeeded", ("id", incoming.Order.Id))));

            var listed = await channels.ListAsync(tenant, outlet, owner, ct);
            Assert.Equal(200, listed.StatusCode);
            Assert.Contains(listed.List!.Orders, o => o.Id == incoming.Order.Id && o.Status == "accepted");

            var ready = await channels.ReadyAsync(tenant, outlet, owner, incoming.Order.Id, ct);
            Assert.Equal(200, ready.StatusCode);
            Assert.Equal("ready_for_pickup", ready.Order!.Status);
            Assert.Equal(1, Convert.ToInt32(await Sql("SELECT COUNT(*) FROM public.restaurant_channel_sync_log WHERE channel_order_id=@id AND action='ready_for_pickup'", ("id", incoming.Order.Id))));

            var zomato = await channels.SimulateAsync(tenant, outlet, owner, "zomato", includeUnmapped: false, ct);
            Assert.Equal(201, zomato.StatusCode);
            // As the request pipeline does, so the activity log can name who rejected it.
            ActingUser.Set(owner);
            var rejected = await channels.RejectAsync(tenant, outlet, owner, zomato.Order!.Id, "Kitchen closed", ct);
            Assert.Equal(200, rejected.StatusCode);
            Assert.Equal("rejected", rejected.Order!.Status);
            Assert.Equal(owner, await Sql("SELECT actor_id FROM hospitality_private.audit_event WHERE outlet_id=@o AND action='online_order.rejected' AND reason='Kitchen closed'", ("o", outlet)));
            Assert.Equal(1, Convert.ToInt32(await Sql("SELECT COUNT(*) FROM public.restaurant_channel_sync_log WHERE channel_order_id=@id AND action='reject'", ("id", zomato.Order.Id))));

            var roundId = (Guid)(await Sql("SELECT id FROM public.restaurant_orders WHERE session_id=@s", ("s", accepted.Order.SessionId!)))!;
            var lineId = (Guid)(await Sql("SELECT id FROM public.restaurant_order_items WHERE order_id=@r ORDER BY item_name LIMIT 1", ("r", roundId)))!;
            var bill = Guid.NewGuid();
            var issued = new DateTimeOffset(2026, 12, 22, 12, 0, 0, TimeSpan.FromMinutes(330)).ToUniversalTime();
            await Sql("""
                INSERT INTO public.restaurant_bills(id,tenant_id,outlet_id,order_id,order_version,currency,bill_number,operation_id,request_hash,calculation_version,policy_snapshot,receipt_snapshot,subtotal_minor,discount_minor,service_minor,taxable_minor,tax_minor,rounding_minor,total_minor,status,version,issued_by,issued_at)
                VALUES(@b,@t,@o,@r,1,'INR',@n,@op,repeat('a',64),'legacy','{}','{}',25000,0,0,25000,1250,0,26250,'paid',1,@u,@issued)
                """, ("b", bill), ("t", tenant), ("o", outlet), ("r", roundId), ("n", "AGG-" + bill.ToString("N")[..8]),
                ("op", Guid.NewGuid()), ("u", owner), ("issued", issued));
            var billLine = (Guid)(await Sql("""
                INSERT INTO public.restaurant_bill_lines(bill_id,order_id,order_item_id,tenant_id,outlet_id,item_name,modifiers,quantity,unit_minor,modifier_minor,gross_minor,item_discount_minor,bill_discount_minor,bill_discount_eligible,service_minor,taxable_minor,tax_minor,total_minor,price_mode,treatment)
                VALUES(@b,@r,@i,@t,@o,'Paneer','[]',2,12500,0,25000,0,0,true,0,25000,1250,26250,'exclusive','intra_state') RETURNING id
                """, ("b", bill), ("r", roundId), ("i", lineId), ("t", tenant), ("o", outlet)))!;
            await Sql("""
                INSERT INTO public.restaurant_bill_tax_components(bill_line_id,bill_id,tenant_id,outlet_id,code,rate_bps,amount_minor)
                VALUES(@l,@b,@t,@o,'CGST',250,625),(@l,@b,@t,@o,'SGST',250,625)
                """, ("b", bill), ("l", billLine), ("t", tenant), ("o", outlet));
            var payOp = Guid.NewGuid();
            await Sql("""
                INSERT INTO public.restaurant_bill_events(bill_id,tenant_id,outlet_id,version,event_type,actor_id,operation_id)
                VALUES(@b,@t,@o,1,'payment_recorded',@u,@op)
                """, ("b", bill), ("t", tenant), ("o", outlet), ("u", owner), ("op", payOp));
            await Sql("""
                INSERT INTO public.restaurant_bill_payments(bill_id,tenant_id,outlet_id,operation_id,request_hash,method,amount_minor,recorded_by,cash_tendered_minor,cash_change_minor,resulting_bill_version,remaining_minor)
                VALUES(@b,@t,@o,@op,repeat('b',64),'cash',26250,@u,26250,0,1,0)
                """, ("b", bill), ("t", tenant), ("o", outlet), ("op", payOp), ("u", owner));

            var report = await reports.ReadAsync(tenant, outlet, owner, new DateOnly(2026, 12, 22), new DateOnly(2026, 12, 22), ct);
            Assert.True(report.StatusCode == 200, report.Error ?? report.StatusCode.ToString());
            Assert.Contains(report.Report!.Channels, c => c.Name == "Swiggy" && c.AmountMinor == 26_250);
        }
        finally
        {
            async Task Try(string sql, params (string, object)[] args)
            {
                try { await Sql(sql, args); } catch (PostgresException) { }
            }
            await Try("DELETE FROM public.restaurant_channel_sync_log WHERE outlet_id=@o", ("o", outlet));
            await Try("DELETE FROM public.restaurant_channel_order_items WHERE outlet_id=@o", ("o", outlet));
            await Try("DELETE FROM public.restaurant_channel_item_maps WHERE outlet_id=@o", ("o", outlet));
            await Try("DELETE FROM public.restaurant_channel_orders WHERE outlet_id=@o", ("o", outlet));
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
            await Try("DELETE FROM public.dining_session_customers WHERE outlet_id=@o", ("o", outlet));
            await Try("DELETE FROM public.dining_sessions WHERE outlet_id=@o", ("o", outlet));
            await Try("DELETE FROM public.restaurant_customers WHERE tenant_id=@t AND phone IN ('9876500101','9876500102')", ("t", tenant));
            await Try("DELETE FROM public.menu_items WHERE tenant_id=@t AND id=@i", ("t", tenant), ("i", paneer));
            await Try("DELETE FROM public.menu_categories WHERE id=@c", ("c", category));
            await Try("DELETE FROM public.kitchen_stations WHERE outlet_id=@o", ("o", outlet));
            await Try("DELETE FROM public.outlets WHERE id=@o", ("o", outlet));
        }
    }
}
