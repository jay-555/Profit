using HospitalityOS.Infrastructure.Persistence;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

namespace HospitalityOS.Application.Tests;

/// <summary>Shift close against a disposable database: IST business dates, settled items, empty days, and cash variance.</summary>
public sealed class ShiftCloseIntegrationTests
{
    [OrderDisposableFact]
    public async Task LoadsPaidDaysEmptyDaysAndCashVarianceWithoutThrowing()
    {
        var connection = Environment.GetEnvironmentVariable("HOS_ORDER_TEST_CONNECTION")
            ?? throw new InvalidOperationException("Set disposable test connection.");
        var tenant = Guid.Parse(Environment.GetEnvironmentVariable("HOS_ORDER_TEST_TENANT")!);
        var owner = Guid.Parse(Environment.GetEnvironmentVariable("HOS_ORDER_TEST_OWNER")!);
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["ConnectionStrings:DefaultConnection"] = connection
        }).Build();
        var reports = new ShiftCloseRepository(config);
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
        var outlet = Guid.NewGuid();
        var area = Guid.NewGuid();
        var table = Guid.NewGuid();
        var session = Guid.NewGuid();
        var order = Guid.NewGuid();
        var item = Guid.NewGuid();
        var bill = Guid.NewGuid();
        var paymentOp = Guid.NewGuid();
        var paidDay = new DateOnly(2026, 12, 22);
        var emptyDay = new DateOnly(2026, 12, 21);

        await Sql("INSERT INTO public.outlets(id,tenant_id,name) VALUES(@o,@t,'Shift close fixture')", ("o", outlet), ("t", tenant));
        await Sql("INSERT INTO public.dining_areas(id,outlet_id,name) VALUES(@a,@o,'Hall')", ("a", area), ("o", outlet));
        await Sql("INSERT INTO public.dining_tables(id,outlet_id,area_id,label,seats) VALUES(@d,@o,@a,'S1',4)", ("d", table), ("o", outlet), ("a", area));
        await Sql("INSERT INTO public.live_dining_tables(table_id,tenant_id,outlet_id,status) VALUES(@d,@t,@o,'occupied')", ("d", table), ("t", tenant), ("o", outlet));
        await Sql("INSERT INTO public.dining_sessions(id,tenant_id,outlet_id,table_id,guest_count,opened_by) VALUES(@s,@t,@o,@d,2,@u)",
            ("s", session), ("t", tenant), ("o", outlet), ("d", table), ("u", owner));
        await Sql("INSERT INTO public.dining_session_table_assignments(session_id,table_id,tenant_id,outlet_id,assigned_by) VALUES(@s,@d,@t,@o,@u)",
            ("s", session), ("d", table), ("t", tenant), ("o", outlet), ("u", owner));
        await Sql("INSERT INTO public.restaurant_orders(id,tenant_id,outlet_id,session_id,status,created_by) VALUES(@r,@t,@o,@s,'confirmed',@u)",
            ("r", order), ("t", tenant), ("o", outlet), ("s", session), ("u", owner));
        await Sql("""
            INSERT INTO public.restaurant_order_items(id,order_id,tenant_id,outlet_id,menu_item_id,item_name,tax_category,unit_price,quantity)
            VALUES(@i,@r,@t,@o,@m,'Tea','exempt',1.00,1)
            """, ("i", item), ("r", order), ("t", tenant), ("o", outlet), ("m", Guid.NewGuid()));

        await using (var tx = await db.BeginTransactionAsync(ct))
        {
            async Task Exec(string sql, params (string, object)[] args)
            {
                await using var cmd = new NpgsqlCommand(sql, db, tx);
                foreach (var (name, value) in args) cmd.Parameters.AddWithValue(name, value);
                await cmd.ExecuteNonQueryAsync(ct);
            }

            await Exec("""
                INSERT INTO public.restaurant_bills(id,tenant_id,outlet_id,order_id,order_version,currency,bill_number,operation_id,request_hash,calculation_version,policy_snapshot,receipt_snapshot,subtotal_minor,discount_minor,service_minor,taxable_minor,tax_minor,rounding_minor,total_minor,status,version,issued_by,issued_at)
                VALUES(@b,@t,@o,@r,0,'INR',@n,@op,repeat('a',64),'legacy','{}','{}',100,0,0,100,0,0,100,'paid',1,@u,timestamptz '2026-12-22 12:00:00+05:30')
                """, ("b", bill), ("t", tenant), ("o", outlet), ("r", order), ("n", "SHIFT-" + bill.ToString("N")[..8]), ("op", Guid.NewGuid()), ("u", owner));
            await Exec("""
                INSERT INTO public.restaurant_bill_lines(bill_id,order_id,order_item_id,tenant_id,outlet_id,item_name,modifiers,quantity,unit_minor,modifier_minor,gross_minor,item_discount_minor,bill_discount_minor,bill_discount_eligible,service_minor,taxable_minor,tax_minor,total_minor,price_mode,treatment)
                VALUES(@b,@r,@i,@t,@o,'Tea','[]',1,100,0,100,0,0,true,0,100,0,100,'exclusive','exempt')
                """, ("b", bill), ("r", order), ("i", item), ("t", tenant), ("o", outlet));
            await Exec("""
                INSERT INTO public.restaurant_bill_events(bill_id,tenant_id,outlet_id,version,event_type,actor_id,operation_id)
                VALUES(@b,@t,@o,1,'payment_recorded',@u,@op)
                """, ("b", bill), ("t", tenant), ("o", outlet), ("u", owner), ("op", paymentOp));
            await Exec("""
                INSERT INTO public.restaurant_bill_payments(bill_id,tenant_id,outlet_id,operation_id,request_hash,method,amount_minor,recorded_by,cash_tendered_minor,cash_change_minor,resulting_bill_version,remaining_minor)
                VALUES(@b,@t,@o,@op,repeat('b',64),'cash',100,@u,100,0,1,0)
                """, ("b", bill), ("t", tenant), ("o", outlet), ("op", paymentOp), ("u", owner));
            await Exec("UPDATE public.restaurant_orders SET status='completed',version=1 WHERE id=@r", ("r", order));
            await tx.CommitAsync(ct);
        }

        var paid = await reports.ReadAsync(tenant, outlet, owner, paidDay, null, ct);
        Assert.Equal(200, paid.StatusCode);
        Assert.NotNull(paid.Report);
        Assert.Equal(100, paid.Report!.TenderTotalMinor);
        Assert.Equal(100, paid.Report.CashExpectedMinor);
        Assert.Contains(paid.Report.Items, row => row.Name == "Tea" && row.Quantity == 1 && row.TotalMinor == 100);
        Assert.Contains(paid.Report.Tenders, row => row.Method == "cash" && row.AmountMinor == 100 && row.Count == 1);

        var counted = await reports.ReadAsync(tenant, outlet, owner, paidDay, 150, ct);
        Assert.Equal(200, counted.StatusCode);
        Assert.Equal(150, counted.Report!.CashCountedMinor);
        Assert.Equal(50, counted.Report.CashVarianceMinor);

        var empty = await reports.ReadAsync(tenant, outlet, owner, emptyDay, null, ct);
        Assert.Equal(200, empty.StatusCode);
        Assert.Empty(empty.Report!.Items);
        Assert.Equal(0, empty.Report.TenderTotalMinor);

        var today = DateOnly.FromDateTime(DateTime.UtcNow.AddMinutes(330));
        var current = await reports.ReadAsync(tenant, outlet, owner, today, 0, ct);
        Assert.Equal(200, current.StatusCode);
        Assert.NotNull(current.Report);

        var denied = await reports.ReadAsync(tenant, outlet, Guid.NewGuid(), paidDay, null, ct);
        Assert.Equal(403, denied.StatusCode);
        Assert.Equal("outlet_access_denied", denied.ErrorCode);
        Assert.Equal("You don't have access to this outlet's close.", denied.Error);
    }
}
