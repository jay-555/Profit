using HospitalityOS.Application.Abstractions.Tenancy;
using Npgsql;
using HospitalityOS.Domain.Constants;
namespace HospitalityOS.Infrastructure.Persistence;
public sealed partial class OrderRepository
{
    public Task<OrderDataResult> SessionSummariesAsync(Guid tenant,Guid outlet,Guid actor,IReadOnlyList<Guid> sessions,CancellationToken ct)
    {
        if(sessions.Count is <1 or >100 || sessions.Contains(Guid.Empty))
            return Task.FromResult(new OrderDataResult(400,Error:"Provide 1–100 valid visit IDs."));
        var ids=sessions.Distinct().ToArray();
        return Data(tenant,outlet,actor,false,async(c,tx)=>{
            var finance = true;
            try { await LiveDiningRepository.Authorize(c,tx,tenant,outlet,actor,Permissions.BillingRead,ct); }
            catch (LiveDiningAccessException) { finance = false; }
            var progress = await CheckProgressSql(c,tx,ct);
            await using var cmd=Scoped(c,tx,tenant,outlet,$"""
                WITH active AS (
                    SELECT id,opened_at FROM public.dining_sessions
                    WHERE tenant_id=@tenant AND outlet_id=@outlet AND closed_at IS NULL AND id=ANY(@ids)
                ), rounds AS (
                    SELECT o.id,o.session_id,o.session_id AS check_id,o.status,o.currency FROM public.restaurant_orders o
                    JOIN active a ON a.id=o.session_id
                    WHERE o.tenant_id=@tenant AND o.outlet_id=@outlet
                ), {progress}, totals AS (
                    SELECT i.order_id,sum(i.quantity*(i.unit_price+coalesce((
                        SELECT sum(m.unit_price) FROM public.restaurant_order_item_modifiers m
                        WHERE m.order_item_id=i.id AND m.tenant_id=@tenant AND m.outlet_id=@outlet
                    ),0))) AS subtotal
                    FROM public.restaurant_order_items i JOIN rounds o ON o.id=i.order_id
                    WHERE i.tenant_id=@tenant AND i.outlet_id=@outlet AND i.voided_at IS NULL AND o.status IN ('draft','confirmed')
                    GROUP BY i.order_id
                )
                SELECT a.id,
                    count(o.id) FILTER (WHERE o.status='draft'),
                    count(o.id) FILTER (WHERE o.status='confirmed'),
                    count(o.id) FILTER (WHERE o.status='cancelled'),
                    count(o.id) FILTER (WHERE o.status='completed'),
                    coalesce(sum(t.subtotal) FILTER (WHERE o.status='draft'),0),
                    coalesce(sum(t.subtotal) FILTER (WHERE o.status='confirmed'),0),
                    count(o.id) FILTER (WHERE o.currency<>'INR' OR o.status NOT IN ('draft','confirmed','cancelled','completed')),
                    coalesce(k.ready_count,0),
                    (count(o.id) FILTER (WHERE o.status='completed')>0 OR EXISTS(SELECT 1 FROM public.restaurant_bills b WHERE b.session_id=a.id AND b.tenant_id=@tenant AND b.outlet_id=@outlet AND b.superseded_at IS NULL)),
                    a.opened_at,
                    coalesce(f.partial,false) OR EXISTS(SELECT 1 FROM public.restaurant_bills b WHERE b.session_id=a.id AND b.tenant_id=@tenant AND b.outlet_id=@outlet AND b.superseded_at IS NULL AND b.status='partially_paid'),
                    coalesce(k.sent_count,0),coalesce(k.served_count,0),coalesce(k.missing_ticket,false),f.due,coalesce(f.payment_pending,false)
                FROM active a LEFT JOIN kitchen k ON k.check_id=a.id LEFT JOIN balances f ON f.check_id=a.id LEFT JOIN rounds o ON o.session_id=a.id
                LEFT JOIN totals t ON t.order_id=o.id GROUP BY a.id,a.opened_at,k.ready_count,k.sent_count,k.served_count,k.missing_ticket,f.due,f.partial,f.payment_pending ORDER BY a.id
                """);
            cmd.Parameters.AddWithValue("finance",finance);
            cmd.Parameters.AddWithValue("ids",ids);
            var rows=new List<SessionOrderSummary>();
            await using(var rd=await cmd.ExecuteReaderAsync(ct)){
                while(await rd.ReadAsync(ct)){
                    if(rd.GetInt64(7)>0)return new(409,Error:"Unsupported visit currency or order status.");
                    rows.Add(new(rd.GetGuid(0),"INR",rd.GetInt64(1),rd.GetInt64(2),rd.GetInt64(3),rd.GetInt64(4),rd.GetDecimal(5),rd.GetDecimal(6),rd.GetInt64(8),rd.GetBoolean(9),rd.GetFieldValue<DateTimeOffset>(10),rd.GetBoolean(11),
                        rd.GetInt64(12),rd.GetInt64(13),rd.GetBoolean(14),rd.IsDBNull(15)?null:rd.GetDecimal(15),rd.GetBoolean(16)));
                }
            }
            return rows.Count!=ids.Length?new(404,Error:"Active visit not found."):new(200,rows);
        },ct);
    }
}
