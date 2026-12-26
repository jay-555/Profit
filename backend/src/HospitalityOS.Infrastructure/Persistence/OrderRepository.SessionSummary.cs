using HospitalityOS.Application.Abstractions.Tenancy;
using Npgsql;
namespace HospitalityOS.Infrastructure.Persistence;
public sealed partial class OrderRepository
{
    public Task<OrderDataResult> SessionSummariesAsync(Guid tenant,Guid outlet,Guid actor,IReadOnlyList<Guid> sessions,CancellationToken ct)
    {
        if(sessions.Count is <1 or >100 || sessions.Contains(Guid.Empty))
            return Task.FromResult(new OrderDataResult(400,Error:"Provide 1–100 valid visit IDs."));
        var ids=sessions.Distinct().ToArray();
        return Data(tenant,outlet,actor,false,async(c,tx)=>{
            await using var cmd=Scoped(c,tx,tenant,outlet,"""
                WITH active AS (
                    SELECT id,opened_at FROM public.dining_sessions
                    WHERE tenant_id=@tenant AND outlet_id=@outlet AND closed_at IS NULL AND id=ANY(@ids)
                ), orders AS (
                    SELECT o.id,o.session_id,o.status,o.currency FROM public.restaurant_orders o
                    JOIN active a ON a.id=o.session_id
                    WHERE o.tenant_id=@tenant AND o.outlet_id=@outlet
                ), totals AS (
                    SELECT i.order_id,sum(i.quantity*(i.unit_price+coalesce((
                        SELECT sum(m.unit_price) FROM public.restaurant_order_item_modifiers m
                        WHERE m.order_item_id=i.id AND m.tenant_id=@tenant AND m.outlet_id=@outlet
                    ),0))) AS subtotal
                    FROM public.restaurant_order_items i JOIN orders o ON o.id=i.order_id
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
                    (SELECT count(*) FROM public.restaurant_kot_tickets k JOIN public.restaurant_orders ko ON ko.id=k.order_id AND ko.tenant_id=k.tenant_id AND ko.outlet_id=k.outlet_id
                        WHERE ko.session_id=a.id AND ko.status='confirmed' AND k.status='ready' AND k.tenant_id=@tenant AND k.outlet_id=@outlet),
                    (count(o.id) FILTER (WHERE o.status='completed')>0 OR EXISTS(SELECT 1 FROM public.restaurant_bills b WHERE b.session_id=a.id AND b.tenant_id=@tenant AND b.outlet_id=@outlet AND b.superseded_at IS NULL)),
                    a.opened_at,
                    EXISTS(SELECT 1 FROM public.restaurant_bills b WHERE b.session_id=a.id AND b.tenant_id=@tenant AND b.outlet_id=@outlet AND b.superseded_at IS NULL AND b.status='partially_paid')
                FROM active a LEFT JOIN orders o ON o.session_id=a.id
                LEFT JOIN totals t ON t.order_id=o.id GROUP BY a.id,a.opened_at ORDER BY a.id
                """);
            cmd.Parameters.AddWithValue("ids",ids);
            var rows=new List<SessionOrderSummary>();
            await using(var rd=await cmd.ExecuteReaderAsync(ct)){
                while(await rd.ReadAsync(ct)){
                    if(rd.GetInt64(7)>0)return new(409,Error:"Unsupported visit currency or order status.");
                    rows.Add(new(rd.GetGuid(0),"INR",rd.GetInt64(1),rd.GetInt64(2),rd.GetInt64(3),rd.GetInt64(4),rd.GetDecimal(5),rd.GetDecimal(6),rd.GetInt64(8),rd.GetBoolean(9),rd.GetFieldValue<DateTimeOffset>(10),rd.GetBoolean(11)));
                }
            }
            return rows.Count!=ids.Length?new(404,Error:"Active visit not found."):new(200,rows);
        },ct);
    }
}
