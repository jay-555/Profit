using System.Globalization;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using NpgsqlTypes;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed partial class OrderRepository
{
    public Task<OrderDataResult> ActiveBillsAsync(Guid tenant, Guid outlet, Guid actor, string? query, bool paymentDue,
        string? cursor, int limit, CancellationToken ct)
    {
        var search = query?.Trim() ?? "";
        DateTimeOffset? before = null;
        Guid beforeId = Guid.Empty;
        if (cursor is not null)
        {
            var key = cursor.Split('~', 2);
            if (key.Length != 2 ||
                !DateTimeOffset.TryParseExact(key[0], "O", CultureInfo.InvariantCulture, DateTimeStyles.None, out var timestamp) ||
                !Guid.TryParseExact(key[1], "N", out beforeId))
                return Task.FromResult(new OrderDataResult(400, Error: "Invalid active bills cursor."));
            before = timestamp.ToUniversalTime();
        }
        if (search.Length > 100 || search.Any(char.IsControl) || limit is < 1 or > 50)
            return Task.FromResult(new OrderDataResult(400, Error: "Invalid active bills search or limit."));

        return Data(tenant, outlet, actor, false, async (connection, transaction) =>
        {
            await LiveDiningRepository.Authorize(connection, transaction, tenant, outlet, actor, Permissions.TablesRead, ct);
            async Task<bool> CanRead(string permission)
            {
                try
                {
                    await LiveDiningRepository.Authorize(connection, transaction, tenant, outlet, actor, permission, ct);
                    return true;
                }
                catch (LiveDiningAccessException) { return false; }
            }

            var guests = await CanRead(Permissions.GuestsRead);
            var finance = await CanRead(Permissions.BillingRead);
            if (paymentDue && !finance) throw new LiveDiningAccessException();

            await using var command = Scoped(connection, transaction, tenant, outlet, """
                WITH rounds AS MATERIALIZED (
                    SELECT o.id,o.session_id,o.status,o.updated_at,s.billing_mode='session' AS consolidated,
                           CASE WHEN s.billing_mode='session' THEN s.id ELSE o.id END AS check_id
                    FROM public.restaurant_orders o
                    JOIN public.dining_sessions s ON (s.id,s.tenant_id,s.outlet_id)=(o.session_id,o.tenant_id,o.outlet_id)
                    WHERE o.tenant_id=@tenant AND o.outlet_id=@outlet AND s.closed_at IS NULL AND o.status<>'cancelled'
                ), checks AS (
                    SELECT check_id,session_id,consolidated,max(updated_at) AS updated_at,
                           (array_agg(id ORDER BY (status='draft') DESC,updated_at DESC,id DESC))[1] AS order_id,
                           bool_or(status='draft') AS has_draft,
                           bool_or(status='confirmed') AS has_confirmed
                    FROM rounds GROUP BY check_id,session_id,consolidated
                ), estimates AS (
                    SELECT r.check_id,sum(i.quantity*(i.unit_price+COALESCE(x.price,0))) AS estimate
                    FROM rounds r
                    JOIN public.restaurant_order_items i ON i.order_id=r.id AND i.tenant_id=@tenant AND i.outlet_id=@outlet
                    LEFT JOIN LATERAL (
                        SELECT sum(m.unit_price) AS price FROM public.restaurant_order_item_modifiers m
                        WHERE m.order_item_id=i.id AND m.tenant_id=@tenant AND m.outlet_id=@outlet
                    ) x ON true
                    GROUP BY r.check_id
                ), display AS (
                    SELECT c.check_id,c.session_id,c.order_id,upper(left(replace(c.check_id::text,'-',''),12)) AS reference,
                           CASE WHEN @finance THEN b.bill_number END AS invoice_number,
                           COALESCE(t.labels, CASE WHEN to_jsonb(s)->>'service_mode'='delivery'
                             THEN 'Delivery '||COALESCE(to_jsonb(s)->>'token_number','')
                             WHEN to_jsonb(s)->>'service_mode'='takeaway'
                             THEN 'Takeaway '||COALESCE(to_jsonb(s)->>'token_number','') END) AS labels,
                           g.display_name,g.phone,c.consolidated,
                           CASE WHEN to_jsonb(s)->>'service_mode'='delivery' THEN 'delivery' WHEN to_jsonb(s)->>'service_mode'='takeaway' THEN 'takeaway' ELSE 'dine-in' END AS kind,
                           to_jsonb(s)->>'token_number' AS pickup_token,
                           COALESCE(k.ready_count,0) AS ready_count,
                           COALESCE(k.sent_count,0) AS sent_count,
                           CASE
                               WHEN b.status='paid' THEN 'paid'
                               WHEN b.status='partially_paid' THEN CASE WHEN @finance THEN 'partially-paid' ELSE 'billing' END
                               WHEN b.id IS NOT NULL THEN CASE WHEN @finance THEN 'payment-due' ELSE 'billing' END
                               WHEN c.has_draft THEN 'draft'
                               WHEN NOT k.has_ticket THEN 'awaiting-kitchen'
                               WHEN k.all_served THEN 'served'
                               WHEN k.all_ready THEN 'ready'
                               ELSE 'in-kitchen'
                           END AS state,
                           CASE WHEN b.id IS NULL THEN e.estimate
                                WHEN @finance THEN (b.total_minor-COALESCE(p.paid,0))/100.0 END AS amount,
                           CASE WHEN b.id IS NULL THEN 'estimate' WHEN @finance THEN 'due' END AS amount_kind,
                           GREATEST(c.updated_at,b.issued_at,p.last_payment,k.updated_at) AS activity
                    FROM checks c JOIN estimates e ON e.check_id=c.check_id
                    JOIN public.dining_sessions s ON s.id=c.session_id AND s.tenant_id=@tenant AND s.outlet_id=@outlet
                    LEFT JOIN public.restaurant_bills b ON b.tenant_id=@tenant AND b.outlet_id=@outlet
                        AND b.superseded_at IS NULL
                        AND ((c.consolidated AND b.session_id=c.session_id AND b.id=(
                              SELECT x.id FROM public.restaurant_bills x
                              WHERE x.session_id=c.session_id AND x.tenant_id=@tenant AND x.outlet_id=@outlet
                                AND x.superseded_at IS NULL
                              ORDER BY (x.status='paid'), x.split_index NULLS FIRST, x.issued_at LIMIT 1)) OR
                             (NOT c.consolidated AND b.order_id=c.order_id AND b.session_id IS NULL))
                    LEFT JOIN LATERAL (
                        SELECT sum(p.amount_minor) AS paid,max(p.recorded_at) AS last_payment
                        FROM public.restaurant_bill_payments p WHERE p.bill_id=b.id AND p.tenant_id=@tenant AND p.outlet_id=@outlet
                    ) p ON true
                    LEFT JOIN LATERAL (
                        SELECT string_agg(d.label,', ' ORDER BY d.label) AS labels
                        FROM public.dining_session_table_assignments a
                        JOIN public.dining_tables d ON d.id=a.table_id AND d.outlet_id=a.outlet_id
                        WHERE a.session_id=c.session_id AND a.tenant_id=@tenant AND a.outlet_id=@outlet AND a.released_at IS NULL
                    ) t ON true
                    LEFT JOIN public.dining_session_customers link ON @guests AND link.session_id=c.session_id
                        AND link.tenant_id=@tenant AND link.outlet_id=@outlet
                    LEFT JOIN public.restaurant_customers g ON g.id=link.customer_id AND g.tenant_id=@tenant
                    LEFT JOIN LATERAL (
                        SELECT count(kt.id)>0 AS has_ticket,
                               bool_and(kt.status='served') AS all_served,
                               bool_and(kt.status IN ('ready','served')) AS all_ready,
                               count(kt.id) FILTER (WHERE kt.status IN ('ready','served')) AS ready_count,
                               count(kt.id) AS sent_count,
                               max(ke.updated_at) AS updated_at
                        FROM rounds r JOIN public.restaurant_kot_tickets kt ON kt.order_id=r.id
                            AND kt.tenant_id=@tenant AND kt.outlet_id=@outlet
                        LEFT JOIN LATERAL (
                            SELECT max(ev.occurred_at) AS updated_at FROM public.restaurant_kot_events ev
                            WHERE ev.ticket_id=kt.id AND ev.tenant_id=@tenant AND ev.outlet_id=@outlet
                        ) ke ON true
                        WHERE r.check_id=c.check_id
                    ) k ON true
                    WHERE (c.has_draft OR c.has_confirmed OR b.status IN ('issued','partially_paid'))
                        AND NOT EXISTS (SELECT FROM public.session_settlements settled
                            WHERE settled.bill_id=b.id AND settled.tenant_id=@tenant AND settled.outlet_id=@outlet)
                )
                SELECT check_id,session_id,order_id,reference,invoice_number,labels,display_name,state,amount,amount_kind,activity,consolidated,
                       kind,ready_count,sent_count,pickup_token
                FROM display
                WHERE (NOT @due OR state IN ('payment-due','partially-paid'))
                  AND (@search='' OR strpos(lower(reference),lower(ltrim(@search,'#')))>0
                    OR strpos(check_id::text,lower(@search))>0 OR strpos(order_id::text,lower(@search))>0
                    OR strpos(lower(coalesce(invoice_number,'')),lower(@search))>0
                    OR strpos(lower(coalesce(labels,'')),lower(@search))>0
                    OR strpos(lower(coalesce(pickup_token,'')),lower(@search))>0
                    OR strpos(lower(kind),lower(@search))>0
                    OR strpos(lower(coalesce(display_name,'')),lower(@search))>0
                    OR (@phone<>'' AND strpos(coalesce(phone,''),@phone)>0))
                  AND (@before IS NULL OR (activity,check_id)<(@before,@before_id))
                ORDER BY activity DESC,check_id DESC LIMIT @limit
                """);
            var phone = new string(search.Where(char.IsAsciiDigit).ToArray());
            command.Parameters.AddWithValue("phone", search.All(c => char.IsAsciiDigit(c) || c is '+' or ' ' or '-' or '(' or ')') &&
                phone.Length >= 4 ? phone : "");
            command.Parameters.AddWithValue("search", search);
            command.Parameters.AddWithValue("due", paymentDue);
            command.Parameters.AddWithValue("guests", guests);
            command.Parameters.AddWithValue("finance", finance);
            command.Parameters.AddWithValue("limit", limit + 1);
            command.Parameters.AddWithValue("before", NpgsqlDbType.TimestampTz, (object?)before ?? DBNull.Value);
            command.Parameters.AddWithValue("before_id", beforeId);

            var rows = new List<ActiveBillRow>();
            await using var reader = await command.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct))
            {
                string? Text(int column) => reader.IsDBNull(column) ? null : reader.GetString(column);
                var kind = Text(12) is "delivery" ? "delivery" : Text(12) is "takeaway" ? "takeaway" : "dine-in";
                rows.Add(new(reader.GetGuid(0),reader.GetGuid(1),reader.GetGuid(2),reader.GetString(3),Text(4),
                    Text(5),Text(6),kind,reader.GetString(7),reader.IsDBNull(8)?null:reader.GetDecimal(8),
                    Text(9),reader.GetFieldValue<DateTimeOffset>(10),reader.GetBoolean(11),
                    reader.IsDBNull(13)?0:Convert.ToInt32(reader.GetValue(13)),
                    reader.IsDBNull(14)?0:Convert.ToInt32(reader.GetValue(14)),
                    Text(15)));
            }
            string? next = null;
            if (rows.Count > limit)
            {
                rows.RemoveAt(limit);
                var last = rows[^1];
                next = FormattableString.Invariant($"{last.UpdatedAt:O}~{last.Id:N}");
            }
            return new(200, new ActiveBillPage(rows, next));
        }, ct);
    }
}
