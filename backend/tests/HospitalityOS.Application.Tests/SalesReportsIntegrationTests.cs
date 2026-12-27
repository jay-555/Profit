using HospitalityOS.Infrastructure.Persistence;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

/// <summary>Sales reports against a disposable billing ledger: settled lines, issued GST, payments and corrections.</summary>
public sealed class SalesReportsIntegrationTests
{
    [OrderDisposableFact]
    public async Task SettledSalesGstAndPaymentsReconcileForADateRange()
    {
        var connection = Environment.GetEnvironmentVariable("HOS_ORDER_TEST_CONNECTION")
            ?? throw new InvalidOperationException("Set disposable test connection.");
        var tenant = Guid.Parse(Environment.GetEnvironmentVariable("HOS_ORDER_TEST_TENANT")!);
        var owner = Guid.Parse(Environment.GetEnvironmentVariable("HOS_ORDER_TEST_OWNER")!);
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["ConnectionStrings:DefaultConnection"] = AppLogin.For(connection)
        }).Build();
        var reports = new SalesReportsRepository(config);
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
        if (await Sql("SELECT to_regclass('public.restaurant_bills') IS NOT NULL") is not true)
            return;

        var outlet = Guid.NewGuid();
        var otherOutlet = Guid.NewGuid();
        var category = Guid.NewGuid();
        var drinks = Guid.NewGuid();
        var station = Guid.NewGuid();
        var naan = Guid.NewGuid();
        var dal = Guid.NewGuid();
        var tea = Guid.NewGuid();
        var cashier = Guid.NewGuid();
        var paidDay = new DateOnly(2026, 12, 22);
        var emptyDay = new DateOnly(2026, 12, 21);
        Guid? cashierMember = null;

        try
        {
            await Sql("INSERT INTO public.outlets(id,tenant_id,name) VALUES(@o,@t,'Sales reports fixture'),(@x,@t,'Other outlet')",
                ("o", outlet), ("x", otherOutlet), ("t", tenant));
            await Sql("INSERT INTO public.menu_categories(id,tenant_id,name,slug) VALUES(@c,@t,'Mains',@cs),(@d,@t,'Drinks',@ds)",
                ("c", category), ("d", drinks), ("t", tenant), ("cs", "mains-" + category.ToString("N")[..8]), ("ds", "drinks-" + drinks.ToString("N")[..8]));
            await Sql("INSERT INTO public.kitchen_stations(id,tenant_id,outlet_id,name) VALUES(@a,@t,@o,'Reports')",
                ("a", station), ("t", tenant), ("o", outlet));
            await Sql("""
                INSERT INTO public.menu_items(id,tenant_id,category_id,station_id,name,base_price)
                VALUES(@naan,@t,@c,@s,'Butter Naan',60),(@dal,@t,@c,@s,'Dal Makhani',240),(@tea,@t,@d,@s,'Tea',100)
                """, ("naan", naan), ("dal", dal), ("tea", tea), ("t", tenant), ("c", category), ("d", drinks), ("s", station));

            await Sql("INSERT INTO auth.users(id,email) VALUES(@u,@e)", ("u", cashier), ("e", cashier + "@example.invalid"));
            cashierMember = (Guid)(await Sql("INSERT INTO public.tenant_members(tenant_id,user_id,role) VALUES(@t,@u,'cashier') RETURNING id",
                ("t", tenant), ("u", cashier)))!;
            await Sql("INSERT INTO public.staff_outlet_assignments(tenant_id,member_id,outlet_id) VALUES(@t,@m,@o)",
                ("t", tenant), ("m", cashierMember.Value), ("o", outlet));

            Task<object?> Run(string text, (string, object)[] args) => Sql(text, args);
            var paid = await SeedBill(Run, tenant, outlet, owner, "paid", "2026-12-22T12:00:00+05:30",
                naan, dal, discount: true, rounding: -40, payments: [("cash", 20_000), ("upi", 16_500)]);
            await SeedBill(Run, tenant, outlet, owner, "issued", "2026-12-22T13:00:00+05:30",
                tea, null, discount: false, rounding: 0, payments: [], teaOnly: true);
            await SeedBill(Run, tenant, outlet, owner, "partially_paid", "2026-12-22T14:00:00+05:30",
                tea, null, discount: false, rounding: 0, payments: [("cash", 5_000)], teaOnly: true, teaTotal: 10_500);
            await SeedBill(Run, tenant, otherOutlet, owner, "paid", "2026-12-22T12:30:00+05:30",
                naan, null, discount: false, rounding: 0, payments: [("cash", 6_300)], naanOnly: true);

            if (await Sql("SELECT to_regclass('public.restaurant_financial_corrections') IS NOT NULL") is true)
            {
                await Sql("""
                    INSERT INTO public.restaurant_financial_corrections(id,tenant_id,outlet_id,bill_id,kind,status,reason,amount_minor,order_item_id,requested_by,approved_by,operation_id,request_hash,approved_at)
                    VALUES(@id,@t,@o,@b,'void','approved','Wrong plate',500,@i,@u,@a,@op,repeat('c',64),timestamptz '2026-12-22 18:00:00+05:30')
                    """, ("id", Guid.NewGuid()), ("t", tenant), ("o", outlet), ("b", paid.BillId), ("i", paid.FirstItemId),
                    ("u", owner), ("a", cashier), ("op", Guid.NewGuid()));
            }

            var paidReport = await reports.ReadAsync(tenant, outlet, owner, paidDay, paidDay, ct);
            Assert.True(paidReport.StatusCode == 200, paidReport.Error ?? paidReport.ErrorCode ?? paidReport.StatusCode.ToString());
            var report = paidReport.Report!;
            Assert.Equal(1, report.SettledBillCount);
            Assert.Equal(36_500, report.SettledBillTotalMinor);
            Assert.Equal(36_540, report.SettledLineTotalMinor);
            Assert.Equal(-40, report.SettledRoundingMinor);
            Assert.Equal(report.SettledLineTotalMinor + report.SettledRoundingMinor, report.SettledBillTotalMinor);
            Assert.Equal(report.Items.Sum(i => i.AmountMinor), report.SettledLineTotalMinor);
            Assert.Equal(report.Categories.Sum(c => c.AmountMinor), report.SettledLineTotalMinor);
            Assert.Contains(report.Items, i => i.Name == "Butter Naan" && i.Quantity == 2 && i.AmountMinor == 11_340);
            Assert.Contains(report.Items, i => i.Name == "Dal Makhani" && i.Quantity == 1 && i.AmountMinor == 25_200);
            Assert.DoesNotContain(report.Items, i => i.Name == "Tea");
            Assert.Contains(report.Categories, c => c.Name == "Mains" && c.AmountMinor == 36_540);
            Assert.Equal(1_200, report.DiscountMinor);
            Assert.Equal(1, report.DiscountedBillCount);
            Assert.Equal(36_500, report.PaymentTotalMinor);
            Assert.Equal(report.SettledBillTotalMinor, report.Waiters.Sum(w => w.AmountMinor));
            Assert.Equal(report.SettledBillTotalMinor, report.Channels.Sum(c => c.AmountMinor));
            Assert.Contains(report.Channels, c => c.Name == "In-house" && c.AmountMinor == 36_500);
            Assert.Contains(report.Payments, p => p.Method == "cash" && p.AmountMinor == 20_000);
            Assert.Contains(report.Payments, p => p.Method == "upi" && p.AmountMinor == 16_500);
            Assert.DoesNotContain(report.Payments, p => p.AmountMinor == 5_000);

            // GST includes the unpaid issued bill and the part-paid bill, after discounts on the settled bill.
            Assert.Equal(3, report.IssuedBillCount);
            Assert.Equal(1_740 + 500 + 500, report.IssuedTaxMinor);
            Assert.Equal(report.Gst.Sum(g => g.TaxMinor), report.IssuedTaxMinor);
            Assert.Equal(report.GstCgstMinor + report.GstSgstMinor + report.GstIgstMinor, report.IssuedTaxMinor);
            Assert.Equal(report.IssuedTaxableMinor + report.IssuedTaxMinor + report.IssuedRoundingMinor, report.IssuedTotalMinor);
            if (report.CorrectionsReady)
                Assert.Contains(report.Corrections, c => c.Kind == "void" && c.AmountMinor == 500);

            var empty = await reports.ReadAsync(tenant, outlet, owner, emptyDay, emptyDay, ct);
            Assert.Equal(200, empty.StatusCode);
            Assert.Equal(0, empty.Report!.SettledBillCount);
            Assert.Empty(empty.Report.Items);
            Assert.Empty(empty.Report.Waiters);
            Assert.Empty(empty.Report.Channels);
            Assert.Equal(0, empty.Report.IssuedTaxMinor);

            var inverted = await reports.ReadAsync(tenant, outlet, owner, paidDay, emptyDay, ct);
            Assert.Equal(400, inverted.StatusCode);

            var denied = await reports.ReadAsync(tenant, outlet, cashier, paidDay, paidDay, ct);
            Assert.Equal(403, denied.StatusCode);

            var other = await reports.ReadAsync(tenant, otherOutlet, owner, paidDay, paidDay, ct);
            Assert.Equal(200, other.StatusCode);
            Assert.Equal(6_300, other.Report!.SettledBillTotalMinor);
            Assert.DoesNotContain(other.Report.Items, i => i.Name == "Dal Makhani");

            // Split bills: superseded parent is ignored; child bills add up without dropping or doubling sales.
            var parent = await SeedBill(Run, tenant, outlet, owner, "paid", "2026-12-22T15:00:00+05:30",
                naan, dal, discount: false, rounding: 0, payments: [("cash", 36_540)]);
            await Sql("UPDATE public.restaurant_bills SET superseded_at=now(), split_role='parent', split_kind='equal', split_count=2 WHERE id=@b", ("b", parent.BillId));
            var childA = await SeedBill(Run, tenant, outlet, owner, "paid", "2026-12-22T15:01:00+05:30",
                naan, null, discount: false, rounding: 0, payments: [("cash", 6_300)], naanOnly: true);
            var childB = await SeedBill(Run, tenant, outlet, owner, "paid", "2026-12-22T15:02:00+05:30",
                tea, null, discount: false, rounding: 0, payments: [("upi", 10_500)], teaOnly: true);
            await Sql("UPDATE public.restaurant_bills SET split_role='child', split_kind='item', split_index=1, split_count=2 WHERE id=@b", ("b", childA.BillId));
            await Sql("UPDATE public.restaurant_bills SET split_role='child', split_kind='item', split_index=2, split_count=2 WHERE id=@b", ("b", childB.BillId));
            await Sql("UPDATE public.restaurant_bill_lines SET sold_quantity=1 WHERE bill_id=@b", ("b", childA.BillId));
            var afterSplit = await reports.ReadAsync(tenant, outlet, owner, paidDay, paidDay, ct);
            Assert.Equal(200, afterSplit.StatusCode);
            Assert.Equal(3, afterSplit.Report!.SettledBillCount);
            Assert.Equal(36_500 + 6_300 + 10_500, afterSplit.Report.SettledBillTotalMinor);
            Assert.Equal(afterSplit.Report.SettledLineTotalMinor + afterSplit.Report.SettledRoundingMinor, afterSplit.Report.SettledBillTotalMinor);
            Assert.Equal(afterSplit.Report.PaymentTotalMinor, afterSplit.Report.SettledBillTotalMinor);
            Assert.Contains(afterSplit.Report.Items, i => i.Name == "Butter Naan" && i.Quantity == 3);
            Assert.Contains(afterSplit.Report.Items, i => i.Name == "Tea" && i.Quantity == 1);
            Assert.Equal(5, afterSplit.Report.IssuedBillCount);
            Assert.Equal(afterSplit.Report.Gst.Sum(g => g.TaxMinor), afterSplit.Report.IssuedTaxMinor);
        }
        finally
        {
            try
            {
                if (db.State == System.Data.ConnectionState.Open)
                {
                    Task<object?> RunCleanup(string text, (string, object)[] args) => Sql(text, args);
                    await Cleanup(RunCleanup, tenant, outlet, otherOutlet, category, drinks, station, naan, dal, tea, cashier, cashierMember);
                }
            }
            catch
            {
                // Keep the original fixture failure visible.
            }
        }
    }

    private static async Task<(Guid BillId, Guid FirstItemId)> SeedBill(
        Func<string, (string, object)[], Task<object?>> sql,
        Guid tenant, Guid outlet, Guid owner, string status, string issuedAt,
        Guid firstMenu, Guid? secondMenu, bool discount, int rounding,
        (string Method, long Amount)[] payments, bool teaOnly = false, bool naanOnly = false, long teaTotal = 10_500)
    {
        var area = Guid.NewGuid();
        var table = Guid.NewGuid();
        var session = Guid.NewGuid();
        var order = Guid.NewGuid();
        var firstItem = Guid.NewGuid();
        var secondItem = secondMenu is null ? (Guid?)null : Guid.NewGuid();
        var bill = Guid.NewGuid();

        await sql("INSERT INTO public.dining_areas(id,outlet_id,name) VALUES(@a,@o,@n)", [("a", area), ("o", outlet), ("n", "Hall " + area.ToString("N")[..8])]);
        await sql("INSERT INTO public.dining_tables(id,outlet_id,area_id,label,seats) VALUES(@d,@o,@a,@l,4)",
            [("d", table), ("o", outlet), ("a", area), ("l", "R" + table.ToString("N")[..4])]);
        await sql("INSERT INTO public.live_dining_tables(table_id,tenant_id,outlet_id,status) VALUES(@d,@t,@o,'occupied')",
            [("d", table), ("t", tenant), ("o", outlet)]);
        await sql("INSERT INTO public.dining_sessions(id,tenant_id,outlet_id,table_id,guest_count,opened_by) VALUES(@s,@t,@o,@d,2,@u)",
            [("s", session), ("t", tenant), ("o", outlet), ("d", table), ("u", owner)]);
        await sql("INSERT INTO public.dining_session_table_assignments(session_id,table_id,tenant_id,outlet_id,assigned_by) VALUES(@s,@d,@t,@o,@u)",
            [("s", session), ("d", table), ("t", tenant), ("o", outlet), ("u", owner)]);
        await sql("INSERT INTO public.restaurant_orders(id,tenant_id,outlet_id,session_id,status,created_by) VALUES(@r,@t,@o,@s,'confirmed',@u)",
            [("r", order), ("t", tenant), ("o", outlet), ("s", session), ("u", owner)]);

        long subtotal, discountMinor, taxable, tax, total;
        if (teaOnly)
        {
            await sql("""
                INSERT INTO public.restaurant_order_items(id,order_id,tenant_id,outlet_id,menu_item_id,item_name,tax_category,unit_price,quantity)
                VALUES(@i,@r,@t,@o,@m,'Tea','food',100.00,1)
                """, [("i", firstItem), ("r", order), ("t", tenant), ("o", outlet), ("m", firstMenu)]);
            subtotal = 10_000; discountMinor = 0; taxable = 10_000; tax = 500; total = teaTotal;
        }
        else if (naanOnly)
        {
            await sql("""
                INSERT INTO public.restaurant_order_items(id,order_id,tenant_id,outlet_id,menu_item_id,item_name,tax_category,unit_price,quantity)
                VALUES(@i,@r,@t,@o,@m,'Butter Naan','food',60.00,1)
                """, [("i", firstItem), ("r", order), ("t", tenant), ("o", outlet), ("m", firstMenu)]);
            subtotal = 6_000; discountMinor = 0; taxable = 6_000; tax = 300; total = 6_300;
        }
        else
        {
            await sql("""
                INSERT INTO public.restaurant_order_items(id,order_id,tenant_id,outlet_id,menu_item_id,item_name,tax_category,unit_price,quantity)
                VALUES(@i,@r,@t,@o,@m,'Butter Naan','food',60.00,2),(@j,@r,@t,@o,@n,'Dal Makhani','food',240.00,1)
                """, [("i", firstItem), ("j", secondItem!), ("r", order), ("t", tenant), ("o", outlet), ("m", firstMenu), ("n", secondMenu!)]);
            subtotal = 36_000; discountMinor = discount ? 1_200 : 0; taxable = 34_800; tax = 1_740; total = 36_540 + rounding;
        }

        var version = payments.Length;
        var issued = DateTimeOffset.Parse(issuedAt).ToUniversalTime();
        await sql("""
            INSERT INTO public.restaurant_bills(id,tenant_id,outlet_id,order_id,order_version,currency,bill_number,operation_id,request_hash,calculation_version,policy_snapshot,receipt_snapshot,subtotal_minor,discount_minor,service_minor,taxable_minor,tax_minor,rounding_minor,total_minor,status,version,issued_by,issued_at)
            VALUES(@b,@t,@o,@r,0,'INR',@n,@op,repeat('a',64),'legacy','{}','{}',@sub,@disc,0,@taxable,@tax,@round,@total,@status,@ver,@u,@issued)
            """, [
            ("b", bill), ("t", tenant), ("o", outlet), ("r", order), ("n", "RPT-" + bill.ToString("N")[..8]), ("op", Guid.NewGuid()),
            ("sub", subtotal), ("disc", discountMinor), ("taxable", taxable), ("tax", tax), ("round", rounding), ("total", total),
            ("status", status), ("ver", version), ("u", owner), ("issued", issued)
        ]);

        if (teaOnly)
        {
            var line = (Guid)(await sql("""
                INSERT INTO public.restaurant_bill_lines(bill_id,order_id,order_item_id,tenant_id,outlet_id,item_name,modifiers,quantity,unit_minor,modifier_minor,gross_minor,item_discount_minor,bill_discount_minor,bill_discount_eligible,service_minor,taxable_minor,tax_minor,total_minor,price_mode,treatment)
                VALUES(@b,@r,@i,@t,@o,'Tea','[]',1,10000,0,10000,0,0,true,0,10000,500,10500,'exclusive','intra_state') RETURNING id
                """, [("b", bill), ("r", order), ("i", firstItem), ("t", tenant), ("o", outlet)]))!;
            await InsertTax(sql, tenant, outlet, bill, line, 250, 250);
        }
        else if (naanOnly)
        {
            var line = (Guid)(await sql("""
                INSERT INTO public.restaurant_bill_lines(bill_id,order_id,order_item_id,tenant_id,outlet_id,item_name,modifiers,quantity,unit_minor,modifier_minor,gross_minor,item_discount_minor,bill_discount_minor,bill_discount_eligible,service_minor,taxable_minor,tax_minor,total_minor,price_mode,treatment)
                VALUES(@b,@r,@i,@t,@o,'Butter Naan','[]',1,6000,0,6000,0,0,true,0,6000,300,6300,'exclusive','intra_state') RETURNING id
                """, [("b", bill), ("r", order), ("i", firstItem), ("t", tenant), ("o", outlet)]))!;
            await InsertTax(sql, tenant, outlet, bill, line, 150, 150);
        }
        else
        {
            var naanLine = (Guid)(await sql("""
                INSERT INTO public.restaurant_bill_lines(bill_id,order_id,order_item_id,tenant_id,outlet_id,item_name,modifiers,quantity,unit_minor,modifier_minor,gross_minor,item_discount_minor,bill_discount_minor,bill_discount_eligible,service_minor,taxable_minor,tax_minor,total_minor,price_mode,treatment)
                VALUES(@b,@r,@i,@t,@o,'Butter Naan','[]',2,6000,0,12000,0,1200,true,0,10800,540,11340,'exclusive','intra_state') RETURNING id
                """, [("b", bill), ("r", order), ("i", firstItem), ("t", tenant), ("o", outlet)]))!;
            var dalLine = (Guid)(await sql("""
                INSERT INTO public.restaurant_bill_lines(bill_id,order_id,order_item_id,tenant_id,outlet_id,item_name,modifiers,quantity,unit_minor,modifier_minor,gross_minor,item_discount_minor,bill_discount_minor,bill_discount_eligible,service_minor,taxable_minor,tax_minor,total_minor,price_mode,treatment)
                VALUES(@b,@r,@i,@t,@o,'Dal Makhani','[]',1,24000,0,24000,0,0,true,0,24000,1200,25200,'exclusive','intra_state') RETURNING id
                """, [("b", bill), ("r", order), ("i", secondItem!), ("t", tenant), ("o", outlet)]))!;
            await InsertTax(sql, tenant, outlet, bill, naanLine, 270, 270);
            await InsertTax(sql, tenant, outlet, bill, dalLine, 600, 600);
        }

        var remaining = total;
        var billVersion = 0;
        foreach (var (method, amount) in payments)
        {
            billVersion++;
            remaining -= amount;
            var op = Guid.NewGuid();
            await sql("""
                INSERT INTO public.restaurant_bill_events(bill_id,tenant_id,outlet_id,version,event_type,actor_id,operation_id)
                VALUES(@b,@t,@o,@v,'payment_recorded',@u,@op)
                """, [("b", bill), ("t", tenant), ("o", outlet), ("v", billVersion), ("u", owner), ("op", op)]);
            if (method == "cash")
            {
                await sql("""
                    INSERT INTO public.restaurant_bill_payments(bill_id,tenant_id,outlet_id,operation_id,request_hash,method,amount_minor,recorded_by,cash_tendered_minor,cash_change_minor,resulting_bill_version,remaining_minor)
                    VALUES(@b,@t,@o,@op,repeat('b',64),'cash',@amt,@u,@amt,0,@v,@rem)
                    """, [("b", bill), ("t", tenant), ("o", outlet), ("op", op), ("amt", amount), ("u", owner), ("v", billVersion), ("rem", remaining)]);
            }
            else
            {
                await sql("""
                    INSERT INTO public.restaurant_bill_payments(bill_id,tenant_id,outlet_id,operation_id,request_hash,method,amount_minor,recorded_by,cash_tendered_minor,cash_change_minor,resulting_bill_version,remaining_minor)
                    VALUES(@b,@t,@o,@op,repeat('b',64),@m,@amt,@u,NULL,0,@v,@rem)
                    """, [("b", bill), ("t", tenant), ("o", outlet), ("op", op), ("m", method), ("amt", amount), ("u", owner), ("v", billVersion), ("rem", remaining)]);
            }
        }

        if (status == "paid")
            await sql("UPDATE public.restaurant_orders SET status='completed',version=1 WHERE id=@r", [("r", order)]);
        return (bill, firstItem);
    }

    private static Task InsertTax(Func<string, (string, object)[], Task<object?>> sql, Guid tenant, Guid outlet, Guid bill, Guid line, long cgst, long sgst) =>
        sql("""
            INSERT INTO public.restaurant_bill_tax_components(bill_line_id,bill_id,tenant_id,outlet_id,code,rate_bps,amount_minor)
            VALUES(@l,@b,@t,@o,'CGST',250,@c),(@l,@b,@t,@o,'SGST',250,@s)
            """, [("l", line), ("b", bill), ("t", tenant), ("o", outlet), ("c", cgst), ("s", sgst)]);

    private static async Task Cleanup(
        Func<string, (string, object)[], Task<object?>> sql,
        Guid tenant, Guid outlet, Guid otherOutlet, Guid category, Guid drinks, Guid station,
        Guid naan, Guid dal, Guid tea, Guid cashier, Guid? cashierMember)
    {
        foreach (var scope in new[] { outlet, otherOutlet })
        {
            await Try(sql, "DELETE FROM public.restaurant_financial_corrections WHERE outlet_id=@o", [("o", scope)]);
            await Try(sql, "DELETE FROM public.restaurant_due_collections WHERE outlet_id=@o", [("o", scope)]);
            await Try(sql, "DELETE FROM public.restaurant_bill_tax_components WHERE outlet_id=@o", [("o", scope)]);
            await Try(sql, "DELETE FROM public.restaurant_bill_payments WHERE outlet_id=@o", [("o", scope)]);
            await Try(sql, "DELETE FROM public.restaurant_bill_events WHERE outlet_id=@o", [("o", scope)]);
            await Try(sql, "DELETE FROM public.restaurant_bill_lines WHERE outlet_id=@o", [("o", scope)]);
            await Try(sql, "DELETE FROM public.restaurant_bills WHERE outlet_id=@o", [("o", scope)]);
            await Try(sql, "DELETE FROM public.restaurant_order_items WHERE outlet_id=@o", [("o", scope)]);
            await Try(sql, "DELETE FROM public.restaurant_orders WHERE outlet_id=@o", [("o", scope)]);
            await Try(sql, "DELETE FROM public.dining_session_table_assignments WHERE outlet_id=@o", [("o", scope)]);
            await Try(sql, "DELETE FROM public.dining_sessions WHERE outlet_id=@o", [("o", scope)]);
            await Try(sql, "DELETE FROM public.live_dining_tables WHERE outlet_id=@o", [("o", scope)]);
            await Try(sql, "DELETE FROM public.dining_tables WHERE outlet_id=@o", [("o", scope)]);
            await Try(sql, "DELETE FROM public.dining_areas WHERE outlet_id=@o", [("o", scope)]);
        }
        if (cashierMember is Guid member)
        {
            await Try(sql, "DELETE FROM public.staff_outlet_assignments WHERE member_id=@m", [("m", member)]);
            await Try(sql, "DELETE FROM public.tenant_members WHERE id=@m", [("m", member)]);
        }
        await Try(sql, "DELETE FROM auth.users WHERE id=@u", [("u", cashier)]);
        await Try(sql, "DELETE FROM public.menu_items WHERE id IN (@a,@b,@c)", [("a", naan), ("b", dal), ("c", tea)]);
        await Try(sql, "DELETE FROM public.kitchen_stations WHERE id=@s", [("s", station)]);
        await Try(sql, "DELETE FROM public.menu_categories WHERE id IN (@a,@b)", [("a", category), ("b", drinks)]);
        await Try(sql, "DELETE FROM public.outlets WHERE id IN (@a,@b)", [("a", outlet), ("b", otherOutlet)]);
    }

    private static async Task Try(Func<string, (string, object)[], Task<object?>> sql, string text, (string, object)[] args)
    {
        try { await sql(text, args); } catch (PostgresException) { }
    }
}
