using HospitalityOS.Application.Abstractions.Reports;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Reports;
using HospitalityOS.Domain.Constants;
using Microsoft.Extensions.Configuration;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed class SalesReportsRepository(IConfiguration configuration) : ISalesReportsRepository
{
    public async Task<SalesReportResult> ReadAsync(Guid tenant, Guid outlet, Guid actor, DateOnly from, DateOnly to, CancellationToken ct)
    {
        try
        {
            var rangeError = SalesReportCalculator.ValidateRange(from, to);
            if (rangeError is not null)
                return new(400, Error: rangeError, ErrorCode: "invalid_date_range");

            var connectionString = configuration.GetConnectionString("DefaultConnection");
            if (string.IsNullOrWhiteSpace(connectionString))
                return new(503, Error: "Reports cannot reach the database right now. Try again shortly.", ErrorCode: "database_unavailable");

            // Npgsql only writes UTC offsets to timestamptz. Keep the IST business-day window, then convert.
            var start = new DateTimeOffset(from.ToDateTime(TimeOnly.MinValue), TimeSpan.FromMinutes(330)).ToUniversalTime();
            var end = new DateTimeOffset(to.AddDays(1).ToDateTime(TimeOnly.MinValue), TimeSpan.FromMinutes(330)).ToUniversalTime();

            await using var c = new NpgsqlConnection(connectionString);
            await c.OpenAsync(ct);
            await using var tx = await c.BeginTransactionAsync(ct);
            await LiveDiningRepository.AuthorizeAll(c, tx, tenant, outlet, actor, [Permissions.ReportsRead, Permissions.BillingRead], ct);

            var settledBillCount = 0;
            long settledBillTotal = 0, settledRounding = 0, discountMinor = 0;
            var discountedBillCount = 0;
            await using (var cmd = Sql(c, tx, tenant, outlet, $"""
                SELECT COUNT(*)::int,
                       COALESCE(SUM(total_minor), 0)::bigint,
                       COALESCE(SUM(rounding_minor), 0)::bigint,
                       COALESCE(SUM(discount_minor) FILTER (WHERE NOT {BillingRepository.ComplimentarySql}), 0)::bigint,
                       COUNT(*) FILTER (WHERE discount_minor > 0 AND NOT {BillingRepository.ComplimentarySql})::int
                FROM public.restaurant_bills
                WHERE tenant_id=@tenant AND outlet_id=@outlet AND status='paid'
                  AND superseded_at IS NULL
                  AND issued_at>=@start AND issued_at<@end
                """, ("start", start), ("end", end)))
            await using (var reader = await cmd.ExecuteReaderAsync(ct))
            {
                if (await reader.ReadAsync(ct))
                {
                    settledBillCount = reader.GetInt32(0);
                    settledBillTotal = reader.GetInt64(1);
                    settledRounding = reader.GetInt64(2);
                    discountMinor = reader.GetInt64(3);
                    discountedBillCount = reader.GetInt32(4);
                }
            }

            var issuedBillCount = 0;
            long issuedTaxable = 0, issuedTax = 0, issuedRounding = 0, issuedTotal = 0;
            await using (var cmd = Sql(c, tx, tenant, outlet, """
                SELECT COUNT(*)::int,
                       COALESCE(SUM(taxable_minor), 0)::bigint,
                       COALESCE(SUM(tax_minor), 0)::bigint,
                       COALESCE(SUM(rounding_minor), 0)::bigint,
                       COALESCE(SUM(total_minor), 0)::bigint
                FROM public.restaurant_bills
                WHERE tenant_id=@tenant AND outlet_id=@outlet
                  AND superseded_at IS NULL
                  AND issued_at>=@start AND issued_at<@end
                """, ("start", start), ("end", end)))
            await using (var reader = await cmd.ExecuteReaderAsync(ct))
            {
                if (await reader.ReadAsync(ct))
                {
                    issuedBillCount = reader.GetInt32(0);
                    issuedTaxable = reader.GetInt64(1);
                    issuedTax = reader.GetInt64(2);
                    issuedRounding = reader.GetInt64(3);
                    issuedTotal = reader.GetInt64(4);
                }
            }

            var items = new List<SalesItemRow>();
            await using (var cmd = Sql(c, tx, tenant, outlet, """
                SELECT l.item_name, l.variant_name, SUM(l.sold_quantity)::int,
                       SUM(l.taxable_minor)::bigint, SUM(l.tax_minor)::bigint, SUM(l.total_minor)::bigint
                FROM public.restaurant_bill_lines l
                JOIN public.restaurant_bills b ON b.id=l.bill_id AND b.tenant_id=l.tenant_id AND b.outlet_id=l.outlet_id
                WHERE l.tenant_id=@tenant AND l.outlet_id=@outlet AND b.status='paid'
                  AND b.superseded_at IS NULL
                  AND b.issued_at>=@start AND b.issued_at<@end
                GROUP BY l.item_name, l.variant_name
                """, ("start", start), ("end", end)))
            await using (var reader = await cmd.ExecuteReaderAsync(ct))
            {
                while (await reader.ReadAsync(ct))
                    items.Add(new(reader.GetString(0), reader.IsDBNull(1) ? null : reader.GetString(1), reader.GetInt32(2), reader.GetInt64(3), reader.GetInt64(4), reader.GetInt64(5)));
            }

            var categories = new List<SalesCategoryRow>();
            await using (var cmd = Sql(c, tx, tenant, outlet, """
                SELECT CASE WHEN coalesce((to_jsonb(oi)->>'is_open_item')::boolean,false) THEN 'Open items' ELSE COALESCE(NULLIF(btrim(c.name), ''), 'Uncategorised') END, SUM(l.sold_quantity)::int, SUM(l.total_minor)::bigint
                FROM public.restaurant_bill_lines l
                JOIN public.restaurant_bills b ON b.id=l.bill_id AND b.tenant_id=l.tenant_id AND b.outlet_id=l.outlet_id
                LEFT JOIN public.restaurant_order_items oi ON oi.id=l.order_item_id AND oi.order_id=l.order_id AND oi.tenant_id=l.tenant_id AND oi.outlet_id=l.outlet_id
                LEFT JOIN public.menu_items mi ON mi.id=oi.menu_item_id AND mi.tenant_id=l.tenant_id
                LEFT JOIN public.menu_categories c ON c.id=mi.category_id AND c.tenant_id=l.tenant_id
                WHERE l.tenant_id=@tenant AND l.outlet_id=@outlet AND b.status='paid'
                  AND b.superseded_at IS NULL
                  AND b.issued_at>=@start AND b.issued_at<@end
                GROUP BY 1
                """, ("start", start), ("end", end)))
            await using (var reader = await cmd.ExecuteReaderAsync(ct))
            {
                while (await reader.ReadAsync(ct))
                    categories.Add(new(reader.GetString(0), reader.GetInt32(1), reader.GetInt64(2)));
            }

            var gst = new List<GstRateRow>();
            await using (var cmd = Sql(c, tx, tenant, outlet, """
                WITH issued_lines AS (
                  SELECT l.id, l.taxable_minor, l.tax_minor
                  FROM public.restaurant_bill_lines l
                  JOIN public.restaurant_bills b ON b.id=l.bill_id AND b.tenant_id=l.tenant_id AND b.outlet_id=l.outlet_id
                  WHERE l.tenant_id=@tenant AND l.outlet_id=@outlet
                    AND b.superseded_at IS NULL
                    AND b.issued_at>=@start AND b.issued_at<@end
                ),
                line_tax AS (
                  SELECT bill_line_id,
                         COALESCE(SUM(rate_bps), 0)::int AS rate_bps,
                         COALESCE(SUM(amount_minor) FILTER (WHERE code='CGST'), 0)::bigint AS cgst_minor,
                         COALESCE(SUM(amount_minor) FILTER (WHERE code='SGST'), 0)::bigint AS sgst_minor,
                         COALESCE(SUM(amount_minor) FILTER (WHERE code='IGST'), 0)::bigint AS igst_minor
                  FROM public.restaurant_bill_tax_components
                  WHERE tenant_id=@tenant AND outlet_id=@outlet
                  GROUP BY bill_line_id
                )
                SELECT COALESCE(t.rate_bps, 0),
                       COALESCE(SUM(l.taxable_minor), 0)::bigint,
                       COALESCE(SUM(t.cgst_minor), 0)::bigint,
                       COALESCE(SUM(t.sgst_minor), 0)::bigint,
                       COALESCE(SUM(t.igst_minor), 0)::bigint,
                       COALESCE(SUM(l.tax_minor), 0)::bigint
                FROM issued_lines l
                LEFT JOIN line_tax t ON t.bill_line_id=l.id
                GROUP BY 1
                """, ("start", start), ("end", end)))
            await using (var reader = await cmd.ExecuteReaderAsync(ct))
            {
                while (await reader.ReadAsync(ct))
                    gst.Add(new(reader.GetInt32(0), reader.GetInt64(1), reader.GetInt64(2), reader.GetInt64(3), reader.GetInt64(4), reader.GetInt64(5)));
            }

            var payments = new List<PaymentMethodRow>();
            await using (var cmd = Sql(c, tx, tenant, outlet, """
                SELECT p.method, COUNT(*)::int, COALESCE(SUM(p.amount_minor), 0)::bigint
                FROM public.restaurant_bill_payments p
                JOIN public.restaurant_bills b ON b.id=p.bill_id AND b.tenant_id=p.tenant_id AND b.outlet_id=p.outlet_id
                WHERE p.tenant_id=@tenant AND p.outlet_id=@outlet AND b.status='paid'
                  AND b.superseded_at IS NULL
                  AND b.issued_at>=@start AND b.issued_at<@end
                GROUP BY p.method
                """, ("start", start), ("end", end)))
            await using (var reader = await cmd.ExecuteReaderAsync(ct))
            {
                while (await reader.ReadAsync(ct))
                    payments.Add(new(reader.GetString(0), reader.GetInt32(1), reader.GetInt64(2)));
            }

            var dueCollectedMinor = 0L;
            var dueCollectedCount = 0;
            var duesReady = true;
            await tx.SaveAsync("sales_dues", ct);
            try
            {
                await using (var cmd = Sql(c, tx, tenant, outlet, """
                    SELECT COALESCE(SUM(amount_minor), 0)::bigint, COUNT(*)::int
                    FROM public.restaurant_due_collections
                    WHERE tenant_id=@tenant AND outlet_id=@outlet
                      AND collected_at>=@start AND collected_at<@end
                    """, ("start", start), ("end", end)))
                await using (var reader = await cmd.ExecuteReaderAsync(ct))
                {
                    if (await reader.ReadAsync(ct))
                    {
                        dueCollectedMinor = reader.GetInt64(0);
                        dueCollectedCount = reader.GetInt32(1);
                    }
                }
                await tx.ReleaseAsync("sales_dues", ct);
            }
            catch (PostgresException ex) when (ex.SqlState is PostgresErrorCodes.UndefinedTable or PostgresErrorCodes.UndefinedColumn)
            {
                await tx.RollbackAsync("sales_dues", ct);
                duesReady = false;
            }

            SalesReturnSummary? returns = null;
            await using (var ready = Sql(c, tx, tenant, outlet, "SELECT to_regclass('public.restaurant_sales_return_refunds') IS NOT NULL"))
                if (await ready.ExecuteScalarAsync(ct) is true) returns = new(0, 0, 0, 0, 0, []);
            if (returns is not null)
            {
                await using (var cmd = Sql(c, tx, tenant, outlet, """
                    SELECT COUNT(*)::int, COALESCE(SUM(taxable_minor), 0)::bigint, COALESCE(SUM(tax_minor), 0)::bigint,
                           COALESCE(SUM(rounding_minor), 0)::bigint, COALESCE(SUM(total_minor), 0)::bigint
                    FROM public.restaurant_sales_returns
                    WHERE tenant_id=@tenant AND outlet_id=@outlet AND created_at>=@start AND created_at<@end
                    """, ("start", start), ("end", end)))
                await using (var reader = await cmd.ExecuteReaderAsync(ct))
                    if (await reader.ReadAsync(ct))
                        returns = new(reader.GetInt32(0), reader.GetInt64(1), reader.GetInt64(2), reader.GetInt64(3), reader.GetInt64(4), []);
                var byRate = new List<GstRateRow>();
                await using (var cmd = Sql(c, tx, tenant, outlet, """
                    SELECT t.rate, SUM(l.taxable_minor)::bigint, SUM(t.cgst)::bigint, SUM(t.sgst)::bigint, SUM(t.igst)::bigint, SUM(l.tax_minor)::bigint
                    FROM public.restaurant_sales_return_lines l JOIN public.restaurant_sales_returns r ON r.id=l.return_id
                    CROSS JOIN LATERAL (
                      SELECT COALESCE(SUM((x->>'RateBps')::int), 0)::int AS rate,
                             COALESCE(SUM((x->>'AmountMinor')::bigint) FILTER (WHERE x->>'Code'='CGST'), 0) AS cgst,
                             COALESCE(SUM((x->>'AmountMinor')::bigint) FILTER (WHERE x->>'Code'='SGST'), 0) AS sgst,
                             COALESCE(SUM((x->>'AmountMinor')::bigint) FILTER (WHERE x->>'Code'='IGST'), 0) AS igst
                      FROM jsonb_array_elements(l.tax_components) x) t
                    WHERE r.tenant_id=@tenant AND r.outlet_id=@outlet AND r.created_at>=@start AND r.created_at<@end
                    GROUP BY 1 ORDER BY 1
                    """, ("start", start), ("end", end)))
                await using (var reader = await cmd.ExecuteReaderAsync(ct))
                    while (await reader.ReadAsync(ct))
                        byRate.Add(new(reader.GetInt32(0), reader.GetInt64(1), reader.GetInt64(2), reader.GetInt64(3), reader.GetInt64(4), reader.GetInt64(5)));
                returns = returns with { Gst = byRate };
            }

            var corrections = new List<CorrectionKindRow>();
            var correctionsReady = true;
            await tx.SaveAsync("sales_corrections", ct);
            try
            {
                await using (var cmd = Sql(c, tx, tenant, outlet, $"""
                    SELECT kind, COUNT(*)::int, COALESCE(SUM(amount_minor), 0)::bigint
                    FROM public.restaurant_financial_corrections
                    WHERE tenant_id=@tenant AND outlet_id=@outlet AND status='approved'
                      AND approved_at>=@start AND approved_at<@end
                      {(returns is null ? "" : BillingRepository.NotASalesReturnSql)}
                    GROUP BY kind
                    """, ("start", start), ("end", end)))
                await using (var reader = await cmd.ExecuteReaderAsync(ct))
                {
                    while (await reader.ReadAsync(ct))
                        corrections.Add(new(reader.GetString(0), reader.GetInt32(1), reader.GetInt64(2)));
                }
                await tx.ReleaseAsync("sales_corrections", ct);
            }
            catch (PostgresException ex) when (ex.SqlState == PostgresErrorCodes.UndefinedTable)
            {
                await tx.RollbackAsync("sales_corrections", ct);
                correctionsReady = false;
            }

            var waiters = new List<WaiterSalesRow>();
            await using (var cmd = Sql(c, tx, tenant, outlet, """
                SELECT COALESCE(
                         NULLIF(btrim(pr.full_name), ''),
                         NULLIF(btrim(pr.email), ''),
                         'Unassigned'),
                       COUNT(*)::int,
                       COALESCE(SUM(b.total_minor), 0)::bigint
                FROM public.restaurant_bills b
                LEFT JOIN public.restaurant_orders o ON o.id=b.order_id AND o.tenant_id=b.tenant_id AND o.outlet_id=b.outlet_id
                LEFT JOIN public.dining_sessions s ON s.id=COALESCE(b.session_id, o.session_id) AND s.tenant_id=b.tenant_id AND s.outlet_id=b.outlet_id
                LEFT JOIN public.tenant_members m ON m.id=NULLIF(to_jsonb(s)->>'waiter_member_id','')::uuid AND m.tenant_id=b.tenant_id
                LEFT JOIN public.profiles pr ON pr.id=m.user_id
                WHERE b.tenant_id=@tenant AND b.outlet_id=@outlet AND b.status='paid'
                  AND b.superseded_at IS NULL
                  AND b.issued_at>=@start AND b.issued_at<@end
                GROUP BY 1
                """, ("start", start), ("end", end)))
            await using (var reader = await cmd.ExecuteReaderAsync(ct))
            {
                while (await reader.ReadAsync(ct))
                    waiters.Add(new(reader.GetString(0), reader.GetInt32(1), reader.GetInt64(2)));
            }

            var channels = new List<ChannelSalesRow>();
            await using (var cmd = Sql(c, tx, tenant, outlet, """
                SELECT CASE
                         WHEN to_jsonb(s)->>'channel' = 'swiggy' THEN 'Swiggy'
                         WHEN to_jsonb(s)->>'channel' = 'zomato' THEN 'Zomato'
                         ELSE 'In-house'
                       END,
                       COUNT(*)::int,
                       COALESCE(SUM(b.total_minor), 0)::bigint
                FROM public.restaurant_bills b
                LEFT JOIN public.restaurant_orders o ON o.id=b.order_id AND o.tenant_id=b.tenant_id AND o.outlet_id=b.outlet_id
                LEFT JOIN public.dining_sessions s ON s.id=COALESCE(b.session_id, o.session_id) AND s.tenant_id=b.tenant_id AND s.outlet_id=b.outlet_id
                WHERE b.tenant_id=@tenant AND b.outlet_id=@outlet AND b.status='paid'
                  AND b.superseded_at IS NULL
                  AND b.issued_at>=@start AND b.issued_at<@end
                GROUP BY 1
                """, ("start", start), ("end", end)))
            await using (var reader = await cmd.ExecuteReaderAsync(ct))
            {
                while (await reader.ReadAsync(ct))
                    channels.Add(new(reader.GetString(0), reader.GetInt32(1), reader.GetInt64(2)));
            }

            var tagDiscounts = new List<TagDiscountRow>();
            await using (var cmd = Sql(c, tx, tenant, outlet, """
                SELECT policy_snapshot->'SessionInvoice'->>'CustomerTagName',
                       COUNT(*)::int,
                       COALESCE(SUM(discount_minor), 0)::bigint
                FROM public.restaurant_bills
                WHERE tenant_id=@tenant AND outlet_id=@outlet AND status='paid'
                  AND superseded_at IS NULL AND discount_minor > 0
                  AND policy_snapshot->'SessionInvoice'->>'CustomerTagName' IS NOT NULL
                  AND issued_at>=@start AND issued_at<@end
                GROUP BY 1
                """, ("start", start), ("end", end)))
            await using (var reader = await cmd.ExecuteReaderAsync(ct))
            {
                while (await reader.ReadAsync(ct))
                    tagDiscounts.Add(new(reader.GetString(0), reader.GetInt32(1), reader.GetInt64(2)));
            }

            var pointsCount = 0;
            var pointsMinor = 0L;
            await using (var cmd = Sql(c, tx, tenant, outlet, """
                SELECT COUNT(*)::int, COALESCE(SUM(discount_minor), 0)::bigint
                FROM public.restaurant_bills
                WHERE tenant_id=@tenant AND outlet_id=@outlet AND status='paid'
                  AND superseded_at IS NULL AND discount_minor > 0
                  AND policy_snapshot->'SessionInvoice'->>'PointsUsed' IS NOT NULL
                  AND issued_at>=@start AND issued_at<@end
                """, ("start", start), ("end", end)))
            await using (var reader = await cmd.ExecuteReaderAsync(ct))
                if (await reader.ReadAsync(ct)) (pointsCount, pointsMinor) = (reader.GetInt32(0), reader.GetInt64(1));

            var freeBills = new List<FreeBillRow>();
            await using (var cmd = Sql(c, tx, tenant, outlet, $"""
                SELECT policy_snapshot->'SessionInvoice'->>'Complimentary', COUNT(*)::int, COALESCE(SUM(subtotal_minor), 0)::bigint
                FROM public.restaurant_bills
                WHERE tenant_id=@tenant AND outlet_id=@outlet AND status='paid'
                  AND superseded_at IS NULL AND {BillingRepository.ComplimentarySql}
                  AND issued_at>=@start AND issued_at<@end
                GROUP BY 1
                """, ("start", start), ("end", end)))
            await using (var reader = await cmd.ExecuteReaderAsync(ct))
                while (await reader.ReadAsync(ct)) freeBills.Add(new(reader.GetString(0), reader.GetInt32(1), reader.GetInt64(2)));

            await tx.CommitAsync(ct);
            var report = SalesReportCalculator.Assemble(
                from, to, outlet,
                settledBillCount, settledBillTotal, settledRounding,
                issuedBillCount, issuedTaxable, issuedTax, issuedRounding, issuedTotal,
                discountMinor, discountedBillCount,
                items, categories, gst, payments,
                dueCollectedMinor, dueCollectedCount, corrections, correctionsReady, duesReady, waiters, channels, tagDiscounts, pointsCount, pointsMinor, freeBills, returns);
            return new(200, report);
        }
        catch (LiveDiningAccessException)
        {
            return new(403, Error: "You don't have access to this outlet's reports.", ErrorCode: "outlet_access_denied");
        }
        catch (InvalidOperationException ex)
        {
            return new(500, Error: ex.Message, ErrorCode: "report_reconciliation_failed");
        }
        catch (PostgresException ex) when (ex.SqlState is PostgresErrorCodes.UndefinedTable or PostgresErrorCodes.UndefinedColumn)
        {
            return new(503, Error: "Reports need a database update.", ErrorCode: "schema_unavailable");
        }
        catch (NpgsqlException)
        {
            return new(503, Error: "Reports cannot reach the database right now. Try again shortly.", ErrorCode: "database_unavailable");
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
