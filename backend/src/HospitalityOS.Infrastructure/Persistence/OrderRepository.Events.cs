using HospitalityOS.Application.Abstractions.Tenancy;
using Npgsql;
namespace HospitalityOS.Infrastructure.Persistence;
public sealed partial class OrderRepository
{
    public Task<OrderDataResult> EventsAsync(Guid tenant,Guid outlet,Guid actor,Guid order,int offset,int limit,CancellationToken ct)
    {
        if(order==Guid.Empty || offset<0 || limit is <1 or >100)
            return Task.FromResult(new OrderDataResult(400,Error:"Invalid order or paging."));
        return Data(tenant,outlet,actor,false,async(c,tx)=>{
            if(await LoadHeader(c,tx,tenant,outlet,order,false,ct) is null)return new(404);
            await using var cmd=Scoped(c,tx,tenant,outlet,"""
                SELECT version,event_type,actor_id,reason,occurred_at
                FROM public.restaurant_order_events
                WHERE order_id=@order AND tenant_id=@tenant AND outlet_id=@outlet
                ORDER BY version ASC LIMIT @limit OFFSET @offset
                """);
            cmd.Parameters.AddWithValue("order",order);
            cmd.Parameters.AddWithValue("limit",limit+1);
            cmd.Parameters.AddWithValue("offset",offset);
            var rows=new List<OrderAuditEvent>();
            await using(var rd=await cmd.ExecuteReaderAsync(ct))
                while(await rd.ReadAsync(ct))
                    rows.Add(new(rd.GetInt64(0),rd.GetString(1),rd.GetGuid(2),rd.IsDBNull(3)?null:rd.GetString(3),rd.GetFieldValue<DateTimeOffset>(4)));
            return new(200,new OrderAuditPage(rows.Take(limit).ToArray(),offset,limit,rows.Count>limit));
        },ct);
    }
}
