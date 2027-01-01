using HospitalityOS.Domain.Constants;
using Microsoft.Extensions.Configuration;
using HospitalityOS.Application.Abstractions.Tenancy;
using Npgsql;
using NpgsqlTypes;
namespace HospitalityOS.Infrastructure.Persistence;
public sealed partial class KotRepository
{
    /// <summary>How much of a kitchen line (aliased l) was cancelled after it was sent. The line itself keeps what was sent.</summary>
    internal static readonly string CancelledSql=CancelledBefore("true");
    internal static string CancelledBefore(string when)=>$"coalesce((SELECT sum(x.quantity) FROM public.restaurant_order_item_cancellations x WHERE x.order_item_id=l.order_item_id AND x.tenant_id=l.tenant_id AND x.outlet_id=l.outlet_id AND {when}),0)::int";
    public Task<KotResult> ListAsync(Guid tenant,Guid outlet,Guid actor,Guid? station,string? status,int offset,int limit,CancellationToken ct)
        => Execute(tenant,outlet,actor,Guid.Empty,"list",0,station,status,offset,limit,ct);
    public Task<KotResult> OrderTicketsAsync(Guid tenant,Guid outlet,Guid actor,Guid order,CancellationToken ct)
        => Execute(tenant,outlet,actor,order,"order-tickets",0,null,null,0,50,ct);
    public Task<KotResult> DetailAsync(Guid tenant,Guid outlet,Guid actor,Guid ticket,CancellationToken ct)
        => Execute(tenant,outlet,actor,ticket,"detail",0,null,null,0,50,ct);
    public Task<KotResult> EventsAsync(Guid tenant,Guid outlet,Guid actor,Guid ticket,int offset,int limit,CancellationToken ct)
        => Execute(tenant,outlet,actor,ticket,"events",0,null,null,offset,limit,ct);
    public Task<KotResult> TransitionAsync(Guid tenant,Guid outlet,Guid actor,Guid ticket,long version,string action,CancellationToken ct)
        => action is "start" or "ready" or "serve" ? Execute(tenant,outlet,actor,ticket,action,version,null,null,0,50,ct) : Task.FromResult(new KotResult(400,Error:"Invalid action."));
    private async Task<KotResult> Execute(Guid tenant,Guid outlet,Guid actor,Guid ticket,string action,long version,Guid? station,string? status,int offset,int limit,CancellationToken ct)
    {
        if(offset<0 || limit is <1 or >100 || version<0 || (action!="list" && ticket==Guid.Empty) || station==Guid.Empty ||
            (status is not null && status is not ("queued" or "preparing" or "ready" or "served"))) return new(400,Error:"Invalid kitchen request.");
        var write=action is "start" or "ready" or "serve";
        try {
            await using var c=new NpgsqlConnection(configuration.GetConnectionString("DefaultConnection") ?? throw new InvalidOperationException("Missing database connection"));
            await c.OpenAsync(ct);await using var tx=await c.BeginTransactionAsync(ct);
            await LiveDiningRepository.Authorize(c,tx,tenant,outlet,actor,write ? Permissions.KotUpdateStatus : Permissions.KotRead,ct);
            if(action=="order-tickets") await LiveDiningRepository.Authorize(c,tx,tenant,outlet,actor,Permissions.OrdersRead,ct);
            if(write) await LiveDiningRepository.LockOutlet(c,tx,tenant,outlet,actor,ct);
            NpgsqlCommand Sql(string sql){
                var cmd=new NpgsqlCommand(sql,c,tx);
                cmd.Parameters.AddWithValue("tenant",tenant);cmd.Parameters.AddWithValue("outlet",outlet);
                cmd.Parameters.AddWithValue("actor",actor);cmd.Parameters.AddWithValue("ticket",ticket);
                cmd.Parameters.AddWithValue("version",version);cmd.Parameters.AddWithValue("offset",offset);cmd.Parameters.AddWithValue("limit",limit+1);
                cmd.Parameters.AddWithValue("station",NpgsqlDbType.Uuid,(object?)station??DBNull.Value);
                cmd.Parameters.AddWithValue("status",NpgsqlDbType.Text,(object?)status??DBNull.Value);
                return cmd;
            }
            const string scope="tenant_id=@tenant AND outlet_id=@outlet";
            const string columns="id,station_id,station_name,status,version";
            static KotTicket Ticket(NpgsqlDataReader rd)=>new(rd.GetGuid(0),rd.GetGuid(1),rd.GetString(2),rd.GetString(3),rd.GetInt64(4));
            if(action=="order-tickets"){
                await using(var exists=Sql("SELECT 1 FROM public.restaurant_orders WHERE "+scope+" AND id=@ticket"))
                    if(await exists.ExecuteScalarAsync(ct) is null) return new(404);
                var rows=new List<KotTicket>();
                await using(var cmd=Sql("SELECT "+columns+" FROM public.restaurant_kot_tickets WHERE "+scope+" AND order_id=@ticket ORDER BY station_id,id"))
                await using(var rd=await cmd.ExecuteReaderAsync(ct)) while(await rd.ReadAsync(ct)) rows.Add(Ticket(rd));
                await tx.CommitAsync(ct);return new(200,rows.ToArray());
            }
            if(action=="list"){
                var rows=new List<KotTicket>();
                await using(var cmd=Sql("SELECT "+columns+" FROM public.restaurant_kot_tickets WHERE "+scope+" AND (@station IS NULL OR station_id=@station) AND (@status IS NULL OR status=@status) ORDER BY created_at,id OFFSET @offset LIMIT @limit"))
                await using(var rd=await cmd.ExecuteReaderAsync(ct)) while(await rd.ReadAsync(ct)) rows.Add(Ticket(rd));
                await tx.CommitAsync(ct);return new(200,new KotPage(rows.Take(limit).ToArray(),offset,limit,rows.Count>limit));
            }
            KotTicket current;Guid order;DateTimeOffset sentAt=default;
            await using(var cmd=Sql("SELECT "+columns+",order_id,created_at FROM public.restaurant_kot_tickets WHERE "+scope+" AND id=@ticket"+(write?" FOR UPDATE":"")))
            await using(var rd=await cmd.ExecuteReaderAsync(ct)){
                if(!await rd.ReadAsync(ct)) return new(404);
                current=Ticket(rd);order=rd.GetGuid(5);sentAt=rd.GetFieldValue<DateTimeOffset>(6);
            }
            if(write){
                var next=KotLifecycle.Next(current.Status,action);
                if(next is null || current.Version!=version) return new(409,Error:"Ticket changed or transition is invalid.");
                await using(var cmd=Sql("UPDATE public.restaurant_kot_tickets SET status=@next,version=version+1 WHERE "+scope+" AND id=@ticket AND version=@version")){
                    cmd.Parameters.AddWithValue("next",next);
                    if(await cmd.ExecuteNonQueryAsync(ct)!=1) return new(409);
                }
                await using(var cmd=Sql("INSERT INTO public.restaurant_kot_events(ticket_id,order_id,tenant_id,outlet_id,version,event_type,actor_id) SELECT id,order_id,tenant_id,outlet_id,version,status,@actor FROM public.restaurant_kot_tickets WHERE "+scope+" AND id=@ticket"))
                    await cmd.ExecuteNonQueryAsync(ct);
                await tx.CommitAsync(ct);return new(200,current with {Status=next,Version=version+1});
            }
            if(action=="events"){
                var events=new List<KotEvent>();
                await using(var cmd=Sql("SELECT version,event_type,actor_id,occurred_at FROM public.restaurant_kot_events WHERE "+scope+" AND ticket_id=@ticket ORDER BY version OFFSET @offset LIMIT @limit"))
                await using(var rd=await cmd.ExecuteReaderAsync(ct)) while(await rd.ReadAsync(ct)) events.Add(new(rd.GetInt64(0),rd.GetString(1),rd.GetGuid(2),rd.GetFieldValue<DateTimeOffset>(3)));
                await tx.CommitAsync(ct);return new(200,new {Events=events.Take(limit).ToArray(),Offset=offset,Limit=limit,HasMore=events.Count>limit});
            }
            Guid session;
            string? placeLabel=null;
            int kotNumber=0;
            bool guestQr;
            await using(var cmd=Sql($"""
                SELECT o.session_id,
                       CASE WHEN to_jsonb(s)->>'service_mode'='delivery'
                         THEN 'Delivery '||COALESCE(to_jsonb(s)->>'token_number','')
                         WHEN to_jsonb(s)->>'service_mode'='takeaway'
                         THEN 'Token '||COALESCE(to_jsonb(s)->>'token_number','')
                         ELSE COALESCE((
                           SELECT string_agg(d.label, ', ' ORDER BY d.label)
                           FROM public.dining_session_table_assignments a
                           JOIN public.dining_tables d ON d.id=a.table_id AND d.outlet_id=a.outlet_id
                           WHERE a.session_id=o.session_id AND a.tenant_id=o.tenant_id AND a.outlet_id=o.outlet_id
                             AND (a.released_at IS NULL OR a.released_at=s.closed_at)
                         ), 'Dine-in')
                       END,
                       (SELECT count(*) FROM public.restaurant_orders x
                         WHERE x.session_id=o.session_id AND x.tenant_id=o.tenant_id AND x.outlet_id=o.outlet_id
                           AND x.status<>'draft' AND (x.created_at,x.id)<=(o.created_at,o.id))::int,
                       {OrderRepository.FromGuestQrSql("o")}
                FROM public.restaurant_orders o
                JOIN public.dining_sessions s ON s.id=o.session_id AND s.tenant_id=o.tenant_id AND s.outlet_id=o.outlet_id
                WHERE o.tenant_id=@tenant AND o.outlet_id=@outlet AND o.id=@order
                """)){
                cmd.Parameters.AddWithValue("order",order);
                await using var visit=await cmd.ExecuteReaderAsync(ct);
                if(!await visit.ReadAsync(ct)) return new(404);
                session=visit.GetGuid(0);
                placeLabel=visit.IsDBNull(1)?null:visit.GetString(1);
                kotNumber=visit.GetInt32(2);
                guestQr=visit.GetBoolean(3);
            }
            var lines=new List<KotLine>();
            await using(var cmd=Sql("SELECT l.id,l.item_name,l.variant_name,l.quantity,l.notes,l.modifiers::text,"+CancelledSql+" FROM public.restaurant_kot_lines l WHERE l.tenant_id=@tenant AND l.outlet_id=@outlet AND l.ticket_id=@ticket ORDER BY l.id"))
            await using(var rd=await cmd.ExecuteReaderAsync(ct)) while(await rd.ReadAsync(ct)){
                using var json=System.Text.Json.JsonDocument.Parse(rd.GetString(5));
                var cancelled=Math.Min(rd.GetInt32(6),rd.GetInt32(3));
                lines.Add(new(rd.GetGuid(0),rd.GetString(1),rd.IsDBNull(2)?null:rd.GetString(2),rd.GetInt32(3)-cancelled,rd.IsDBNull(4)?null:rd.GetString(4),json.RootElement.Clone(),cancelled));
            }
            await tx.CommitAsync(ct);return new(200,new KotDetail(current,order,session,lines,placeLabel,kotNumber,sentAt,guestQr));
        } catch(PostgresException e) when(e.SqlState==PostgresErrorCodes.UndefinedTable){return new(503,Error:"Kitchen schema unavailable.");}
          catch(PostgresException e) when(e.SqlState==PostgresErrorCodes.UniqueViolation || e.SqlState==PostgresErrorCodes.DeadlockDetected || e.SqlState==PostgresErrorCodes.SerializationFailure){return new(409,Error:"Concurrent ticket conflict.");}
    }
}
