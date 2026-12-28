using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed partial class OrderRepository
{
    // Both screens provide scoped rounds (check_id, session_id, id, status). Count each
    // station ticket once, even if it contains several dishes. Cancellation can close
    // an empty KOT as "served", so only include lines with food still owed or delivered.
    private static async Task<string> CheckProgressSql(NpgsqlConnection c, NpgsqlTransaction tx, CancellationToken ct)
    {
        await using var schema = new NpgsqlCommand("""
            SELECT to_regclass('public.restaurant_order_item_cancellations') IS NOT NULL,
                   to_regclass('public.restaurant_payment_attempts') IS NOT NULL
            """, c, tx);
        await using var reader = await schema.ExecuteReaderAsync(ct);
        await reader.ReadAsync(ct);
        var remaining = reader.GetBoolean(0) ? """
            AND i.quantity > coalesce((SELECT sum(x.quantity) FROM public.restaurant_order_item_cancellations x
                WHERE x.tenant_id=@tenant AND x.outlet_id=@outlet AND x.order_item_id=i.id AND x.outcome='charge'),0)
            """ : "";
        var pending = reader.GetBoolean(1) ? """
            EXISTS (SELECT FROM public.restaurant_payment_attempts a
                WHERE a.tenant_id=@tenant AND a.outlet_id=@outlet AND a.bill_id=b.id
                  AND a.status IN ('pending','creating','review'))
            """ : "false";

        return $"""
            food AS (
                SELECT DISTINCT r.check_id, k.id, k.status
                FROM rounds r
                JOIN public.restaurant_order_items i ON i.order_id=r.id AND i.tenant_id=@tenant AND i.outlet_id=@outlet
                LEFT JOIN public.restaurant_kot_lines l ON l.order_item_id=i.id AND l.order_id=r.id
                    AND l.tenant_id=@tenant AND l.outlet_id=@outlet
                LEFT JOIN public.restaurant_kot_tickets k ON k.id=l.ticket_id AND k.order_id=r.id
                    AND k.tenant_id=@tenant AND k.outlet_id=@outlet
                WHERE r.status='confirmed' AND i.voided_at IS NULL {remaining}
            ), kitchen AS (
                SELECT check_id, count(id) AS sent_count, count(*) FILTER (WHERE status='ready') AS ready_count,
                       count(*) FILTER (WHERE status='served') AS served_count, bool_or(id IS NULL) AS missing_ticket
                FROM food GROUP BY check_id
            ), invoices AS (
                SELECT DISTINCT r.check_id,b.id,b.total_minor,b.status
                FROM rounds r JOIN public.restaurant_bills b ON b.tenant_id=@tenant AND b.outlet_id=@outlet
                  AND b.superseded_at IS NULL AND (b.session_id=r.session_id OR (b.session_id IS NULL AND b.order_id=r.id))
                WHERE @finance
            ), balances AS (
                SELECT b.check_id, sum(CASE WHEN b.status='paid' THEN 0 ELSE greatest(0,b.total_minor-coalesce(p.paid,0)) END)/100.0 AS due,
                       bool_or({pending}) AS payment_pending,
                       bool_or(b.status IN ('paid','partially_paid')) AND bool_or(b.status<>'paid') AS partial
                FROM invoices b
                LEFT JOIN LATERAL (
                    SELECT sum(amount_minor) AS paid FROM public.restaurant_bill_payments
                    WHERE bill_id=b.id AND tenant_id=@tenant AND outlet_id=@outlet
                ) p ON true
                GROUP BY b.check_id
            )
            """;
    }
}
