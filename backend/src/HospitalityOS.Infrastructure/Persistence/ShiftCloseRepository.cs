using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Domain.Constants;
using Microsoft.Extensions.Configuration;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed class ShiftCloseRepository(IConfiguration configuration) : IShiftCloseRepository
{
    public async Task<ShiftCloseResult> ReadAsync(Guid tenant, Guid outlet, Guid actor, DateOnly businessDate, long? cashCountedMinor, CancellationToken ct)
    {
        try
        {
            var connectionString = configuration.GetConnectionString("DefaultConnection");
            if (string.IsNullOrWhiteSpace(connectionString))
                return new(503, Error: "Shift close cannot reach the database right now. Try again shortly.", ErrorCode: "database_unavailable");
            if (cashCountedMinor is < 0)
                return new(400, Error: "Counted cash cannot be negative.", ErrorCode: "invalid_cash_count");
            // Npgsql only writes UTC offsets to timestamptz. Keep the IST business-day window, then convert.
            var start = new DateTimeOffset(businessDate.ToDateTime(TimeOnly.MinValue), TimeSpan.FromMinutes(330)).ToUniversalTime();
            var end = start.AddDays(1);
            await using var c = new NpgsqlConnection(connectionString);
            await c.OpenAsync(ct);
            await using var tx = await c.BeginTransactionAsync(ct);
            await LiveDiningRepository.Authorize(c, tx, tenant, outlet, actor, Permissions.BillingRead, ct);
            var payments = new List<(string Method, long AmountMinor)>();
            var chargedTips = new Dictionary<string, long>(StringComparer.Ordinal);
            await using (var cmd = Sql(c, tx, tenant, outlet, """
                SELECT CASE WHEN p.method='other' THEN 'other: '||(to_jsonb(p)->>'payment_note') ELSE p.method END, p.amount_minor,
                  CASE WHEN p.method='cash' THEN 0 ELSE COALESCE((to_jsonb(p)->>'tip_minor')::bigint,0) END
                FROM public.restaurant_bill_payments p
                JOIN public.restaurant_bills b ON b.id=p.bill_id AND b.tenant_id=p.tenant_id AND b.outlet_id=p.outlet_id
                WHERE p.tenant_id=@tenant AND p.outlet_id=@outlet AND b.superseded_at IS NULL AND p.recorded_at>=@start AND p.recorded_at<@end
                """, ("start", start), ("end", end)))
            await using (var reader = await cmd.ExecuteReaderAsync(ct))
            {
                while (await reader.ReadAsync(ct))
                {
                    var method = reader.GetString(0);
                    payments.Add((method, reader.GetInt64(1)));
                    chargedTips[method] = checked(chargedTips.GetValueOrDefault(method) + reader.GetInt64(2));
                }
            }
            long tips=0, refunds=0, cashRefunds=0;
            await using var support=Sql(c,tx,tenant,outlet,"SELECT to_regclass('public.restaurant_due_collections') IS NOT NULL, to_regclass('public.restaurant_payment_refunds') IS NOT NULL, to_regclass('public.restaurant_sales_return_refunds') IS NOT NULL");
            bool hasDues,hasRefunds,hasReturns;
            await using(var flags=await support.ExecuteReaderAsync(ct))
            {
                await flags.ReadAsync(ct);
                hasDues=flags.GetBoolean(0);
                hasRefunds=flags.GetBoolean(1);
                hasReturns=flags.GetBoolean(2);
            }
            if(hasDues)
            {
                await using var collected=Sql(c,tx,tenant,outlet,"""
                    SELECT amount_minor FROM public.restaurant_due_collections WHERE tenant_id=@tenant
                      AND outlet_id=@outlet AND collected_at>=@start AND collected_at<@end
                    """, ("start",start),("end",end));
                await using(var r=await collected.ExecuteReaderAsync(ct))
                    while(await r.ReadAsync(ct)) payments.Add(("cash",r.GetInt64(0)));
                collected.CommandText="""
                    SELECT COALESCE(sum(tip_minor),0)::bigint FROM public.restaurant_bill_payments WHERE tenant_id=@tenant
                      AND outlet_id=@outlet AND method='cash' AND recorded_at>=@start AND recorded_at<@end
                    """;
                tips=(long)(await collected.ExecuteScalarAsync(ct))!;
            }
            if(hasRefunds)
            {
                await using var paidOut=Sql(c,tx,tenant,outlet,"""
                    SELECT r.amount,p.method FROM public.restaurant_payment_refunds r
                    JOIN public.restaurant_bill_payments p ON p.id=r.payment_id
                    WHERE r.tenant_id=@tenant AND r.outlet_id=@outlet AND r.state='processed'
                      AND r.processed_at>=@start AND r.processed_at<@end
                    """,("start",start),("end",end));
                await using var r=await paidOut.ExecuteReaderAsync(ct);
                while(await r.ReadAsync(ct))
                {
                    refunds=checked(refunds+r.GetInt64(0));
                    if(r.GetString(1)=="cash") cashRefunds=checked(cashRefunds+r.GetInt64(0));
                }
            }
            var adjustments = new List<(string Kind, long AmountMinor, string Reason)>();
            if (hasReturns)
            {
                await using var returned = Sql(c, tx, tenant, outlet, """
                    SELECT r.total_minor, r.refund_method, r.reason_code, r.note, r.credit_note_number || ' · Bill ' || b.bill_number || ' · '
                    FROM public.restaurant_sales_returns r JOIN public.restaurant_bills b ON b.id=r.bill_id
                    WHERE r.tenant_id=@tenant AND r.outlet_id=@outlet AND r.created_at>=@start AND r.created_at<@end ORDER BY r.created_at, r.id
                    """, ("start", start), ("end", end));
                await using var reader = await returned.ExecuteReaderAsync(ct);
                while (await reader.ReadAsync(ct))
                {
                    var amount = reader.GetInt64(0);
                    refunds = checked(refunds + amount);
                    if (reader.GetString(1) == "cash") cashRefunds = checked(cashRefunds + amount);
                    adjustments.Add(("sales_return", amount, reader.GetString(4) + SalesReturnRules.Words(reader.GetString(2), reader.IsDBNull(3) ? null : reader.GetString(3))
                        + " · Given back by " + (reader.GetString(1) == "upi" ? "UPI" : reader.GetString(1))));
                }
            }
            var open = 0;
            await using (var cmd = Sql(c, tx, tenant, outlet, """
                -- One check per table or token: its KOTs and its split bills are one bill to collect. Orders billed one by one stay one check each.
                SELECT count(DISTINCT check_id) FROM (
                  SELECT COALESCE(order_id,session_id,id) AS check_id FROM public.restaurant_bills
                  WHERE tenant_id=@tenant AND outlet_id=@outlet AND superseded_at IS NULL AND status IN ('issued','partially_paid')
                  UNION ALL
                  SELECT CASE WHEN to_jsonb(s)->>'billing_mode'='session' THEN o.session_id ELSE o.id END
                  FROM public.restaurant_orders o LEFT JOIN public.dining_sessions s ON s.id=o.session_id
                  WHERE o.tenant_id=@tenant AND o.outlet_id=@outlet AND o.status='confirmed'
                    AND NOT EXISTS (SELECT 1 FROM public.restaurant_bills b WHERE b.order_id=o.id AND b.tenant_id=o.tenant_id AND b.outlet_id=o.outlet_id)
                ) AS checks
                """))
            {
                open = Convert.ToInt32(await cmd.ExecuteScalarAsync(ct));
            }
            var items = new List<(string Name, int Quantity, long TotalMinor)>();
            await using (var cmd = Sql(c, tx, tenant, outlet, """
                SELECT l.item_name, sum(l.sold_quantity)::int, sum(l.total_minor)::bigint
                FROM public.restaurant_bill_lines l
                JOIN public.restaurant_bills b ON b.id=l.bill_id AND b.tenant_id=l.tenant_id AND b.outlet_id=l.outlet_id
                WHERE l.tenant_id=@tenant AND l.outlet_id=@outlet AND b.status='paid' AND b.superseded_at IS NULL AND b.issued_at>=@start AND b.issued_at<@end
                GROUP BY l.item_name ORDER BY sum(l.total_minor) DESC, l.item_name LIMIT 20
                """, ("start", start), ("end", end)))
            await using (var reader = await cmd.ExecuteReaderAsync(ct))
            {
                while (await reader.ReadAsync(ct)) items.Add((reader.GetString(0), reader.GetInt32(1), reader.GetInt64(2)));
            }
            var correctionsReady = true;
            await tx.SaveAsync("shift_corrections", ct);
            try
            {
                await using (var cmd = Sql(c, tx, tenant, outlet, $"""
                    SELECT kind, amount_minor, reason FROM public.restaurant_financial_corrections
                    WHERE tenant_id=@tenant AND outlet_id=@outlet AND status='approved' AND approved_at>=@start AND approved_at<@end
                    {(hasReturns ? BillingRepository.NotASalesReturnSql : "")}
                    ORDER BY approved_at, id
                    """, ("start", start), ("end", end)))
                await using (var reader = await cmd.ExecuteReaderAsync(ct))
                {
                    while (await reader.ReadAsync(ct)) adjustments.Add((reader.GetString(0), reader.GetInt64(1), reader.GetString(2)));
                }
                await tx.ReleaseAsync("shift_corrections", ct);
            }
            catch (PostgresException ex) when (ex.SqlState == PostgresErrorCodes.UndefinedTable)
            {
                await tx.RollbackAsync("shift_corrections", ct);
                correctionsReady = false;
            }
            await using (var cmd = Sql(c, tx, tenant, outlet, $"""
                SELECT subtotal_minor, bill_number || ' · ' || COALESCE(policy_snapshot->'SessionInvoice'->'Discount'->>'Reason', '')
                FROM public.restaurant_bills
                WHERE tenant_id=@tenant AND outlet_id=@outlet AND status='paid' AND superseded_at IS NULL
                  AND {BillingRepository.ComplimentarySql} AND issued_at>=@start AND issued_at<@end
                ORDER BY issued_at, id
                """, ("start", start), ("end", end)))
            await using (var reader = await cmd.ExecuteReaderAsync(ct))
                while (await reader.ReadAsync(ct)) adjustments.Add(("complimentary", reader.GetInt64(0), reader.GetString(1)));
            await tx.CommitAsync(ct);
            return new(200, ShiftCloseCalculator.Calculate(payments, cashCountedMinor, adjustments, open, items, correctionsReady,refunds,cashRefunds,tips,chargedTips));
        }
        catch (LiveDiningAccessException)
        {
            return new(403, Error: "You don't have access to this outlet's close.", ErrorCode: "outlet_access_denied");
        }
        catch (PostgresException ex) when (ex.SqlState is PostgresErrorCodes.UndefinedTable or PostgresErrorCodes.UndefinedColumn)
        {
            return new(503, Error: "Shift close needs a database update.", ErrorCode: "schema_unavailable");
        }
        catch (NpgsqlException)
        {
            return new(503, Error: "Shift close cannot reach the database right now. Try again shortly.", ErrorCode: "database_unavailable");
        }
    }

    private static NpgsqlCommand Sql(NpgsqlConnection c, NpgsqlTransaction tx, Guid tenant, Guid outlet, string sql, params (string Name, object Value)[] extra)
    {
        var cmd = new NpgsqlCommand(sql, c, tx);
        cmd.Parameters.AddWithValue("tenant", tenant);
        cmd.Parameters.AddWithValue("outlet", outlet);
        foreach (var (name, value) in extra)
            cmd.Parameters.AddWithValue(name, value is DateTimeOffset instant ? instant.ToUniversalTime() : value);
        return cmd;
    }
}
