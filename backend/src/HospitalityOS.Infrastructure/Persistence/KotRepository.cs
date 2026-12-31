using HospitalityOS.Domain.Constants;
using HospitalityOS.Application.Abstractions.Tenancy;
using Microsoft.Extensions.Configuration;
using Npgsql;
namespace HospitalityOS.Infrastructure.Persistence;
public sealed partial class KotRepository(IConfiguration configuration) : IKotRepository
{
    public async Task<KotDispatchResult> DispatchAsync(Guid tenant,Guid outlet,Guid actor,Guid order,Guid dispatch,long version,CancellationToken ct)
    {
        if(order==Guid.Empty || dispatch==Guid.Empty || version<0) return new(400,Error:"Invalid dispatch request.");
        try {
            await using var c=new NpgsqlConnection(configuration.GetConnectionString("DefaultConnection") ?? throw new InvalidOperationException("Missing database connection"));
            await c.OpenAsync(ct);
            await using var tx=await c.BeginTransactionAsync(ct);
            await LiveDiningRepository.Authorize(c,tx,tenant,outlet,actor,Permissions.KotCreate,ct);
            await LiveDiningRepository.LockOutlet(c,tx,tenant,outlet,actor,ct);
            var result=await DispatchInTransactionAsync(c,tx,tenant,outlet,actor,order,dispatch,version,ct);
            if(result.StatusCode is 200 or 201) await tx.CommitAsync(ct);
            return result;
        } catch(PostgresException e) when(e.SqlState==PostgresErrorCodes.UndefinedTable){return new(503,Error:"Kitchen schema unavailable.");}
          catch(PostgresException e) when(e.SqlState==PostgresErrorCodes.UniqueViolation || e.SqlState==PostgresErrorCodes.DeadlockDetected || e.SqlState==PostgresErrorCodes.SerializationFailure){return new(409,Error:"Concurrent dispatch conflict.");}
    }

    /// <summary>Creates the kitchen tickets for a confirmed order inside the caller's transaction. The caller authorizes, locks the outlet and commits.</summary>
    internal static async Task<KotDispatchResult> DispatchInTransactionAsync(NpgsqlConnection c,NpgsqlTransaction tx,Guid tenant,Guid outlet,Guid actor,Guid order,Guid dispatch,long version,CancellationToken ct)
    {
        NpgsqlCommand Sql(string sql){
            var cmd=new NpgsqlCommand(sql,c,tx);
            cmd.Parameters.AddWithValue("tenant",tenant);cmd.Parameters.AddWithValue("outlet",outlet);
            cmd.Parameters.AddWithValue("actor",actor);cmd.Parameters.AddWithValue("order",order);
            cmd.Parameters.AddWithValue("dispatch",dispatch);cmd.Parameters.AddWithValue("version",version);
            return cmd;
        }
        await using(var cmd=Sql("SELECT 1 FROM public.restaurant_orders WHERE id=@order AND tenant_id=@tenant AND outlet_id=@outlet FOR UPDATE"))
            if(await cmd.ExecuteScalarAsync(ct) is null) return new(404);
        async Task<List<KotTicket>> Read(){
            await using var cmd=Sql("SELECT id,station_id,station_name,status,version FROM public.restaurant_kot_tickets WHERE order_id=@order AND tenant_id=@tenant AND outlet_id=@outlet ORDER BY station_id");
            await using var rd=await cmd.ExecuteReaderAsync(ct);
            var tickets=new List<KotTicket>();
            while(await rd.ReadAsync(ct)) tickets.Add(new(rd.GetGuid(0),rd.GetGuid(1),rd.GetString(2),rd.GetString(3),rd.GetInt64(4)));
            return tickets;
        }
        var existing=await Read();
        if(existing.Count>0){
            await using var replay=Sql("SELECT count(*) FROM public.restaurant_kot_tickets WHERE order_id=@order AND tenant_id=@tenant AND outlet_id=@outlet AND dispatch_id=@dispatch AND order_version=@version AND created_by=@actor");
            if((long)(await replay.ExecuteScalarAsync(ct))! != existing.Count) return new(409,Error:"Order already dispatched.");
            return new(200,existing);
        }
        await using(var active=Sql("SELECT 1 FROM public.restaurant_orders o JOIN public.dining_sessions s ON s.id=o.session_id AND s.tenant_id=o.tenant_id AND s.outlet_id=o.outlet_id WHERE o.id=@order AND o.tenant_id=@tenant AND o.outlet_id=@outlet AND o.status='confirmed' AND o.version=@version AND s.closed_at IS NULL FOR UPDATE OF s"))
            if(await active.ExecuteScalarAsync(ct) is null) return new(409,Error:"Order must be confirmed at the current version on an active visit.");
        const string scope="i.order_id=@order AND i.tenant_id=@tenant AND i.outlet_id=@outlet";
        // Freeze this order's dishes, then their stations, until the ticket is saved; catalog writers need not share advisory locks.
        // Only these rows are locked: a lock on the whole tables made every restaurant's menu edits and sends wait for each other,
        // and could deadlock with a station being deleted, which also updates menu_items.
        await using(var dishes=Sql("SELECT m.id FROM public.menu_items m WHERE m.tenant_id=@tenant AND m.id IN (SELECT i.menu_item_id FROM public.restaurant_order_items i WHERE "+scope+") ORDER BY m.id FOR SHARE"))
            await dishes.ExecuteNonQueryAsync(ct);
        var extras=await MenuExtrasSql.ForAsync(c,tx,ct);
        await using(var routes=Sql($"SELECT s.id FROM public.kitchen_stations s WHERE s.tenant_id=@tenant AND s.id IN (SELECT CASE WHEN coalesce((to_jsonb(i)->>'is_open_item')::boolean,false) THEN NULLIF(to_jsonb(i)->>'station_id','')::uuid ELSE {extras.Station} END FROM public.restaurant_order_items i LEFT JOIN public.menu_items m ON m.id=i.menu_item_id AND m.tenant_id=i.tenant_id WHERE "+scope+") ORDER BY s.id FOR SHARE"))
            await routes.ExecuteNonQueryAsync(ct);
        var route=$" LEFT JOIN public.menu_items m ON m.id=i.menu_item_id AND m.tenant_id=i.tenant_id AND m.archived_at IS NULL JOIN public.kitchen_stations s ON s.id=CASE WHEN coalesce((to_jsonb(i)->>'is_open_item')::boolean,false) THEN NULLIF(to_jsonb(i)->>'station_id','')::uuid ELSE {extras.Station} END AND s.tenant_id=i.tenant_id AND (s.outlet_id=i.outlet_id OR s.outlet_id IS NULL) AND s.is_active ";
        long count;
        await using(var total=Sql("SELECT count(*) FROM public.restaurant_order_items i WHERE "+scope))
            count=(long)(await total.ExecuteScalarAsync(ct))!;
        await using(var routed=Sql("SELECT count(*) FROM public.restaurant_order_items i"+route+" WHERE "+scope))
            if(count==0 || (long)(await routed.ExecuteScalarAsync(ct))! != count) return new(409,Error:"A dish has no active station for this outlet. Check its station in Menu, then retry this order.");
        long stationCount;
        await using(var stations=Sql("SELECT count(DISTINCT s.id) FROM public.restaurant_order_items i"+route+" WHERE "+scope))
            stationCount=(long)(await stations.ExecuteScalarAsync(ct))!;
        if(stationCount==0) return new(409,Error:"Incomplete dispatch routing.");
        await using(var tickets=Sql("INSERT INTO public.restaurant_kot_tickets(tenant_id,outlet_id,order_id,dispatch_id,order_version,station_id,station_name,created_by) SELECT DISTINCT @tenant,@outlet,@order,@dispatch,@version,s.id,s.name,@actor FROM public.restaurant_order_items i"+route+" WHERE "+scope))
            if(await tickets.ExecuteNonQueryAsync(ct)!=stationCount) return new(409,Error:"Incomplete dispatch tickets.");
        // A combo is one line at its own station, with what it holds listed first. A packing charge is no work for the kitchen.
        var contents=extras.Applied
            ? "COALESCE((SELECT jsonb_agg(jsonb_build_object('groupName','Includes','optionName',ci.quantity||' × '||part.name||COALESCE(' ('||pv.name||')','')||CASE WHEN i.quantity>1 THEN ' each' ELSE '' END) ORDER BY ci.sort_order,ci.id) FROM public.menu_combo_items ci JOIN public.menu_items part ON part.id=ci.menu_item_id LEFT JOIN public.menu_item_variants pv ON pv.id=ci.variant_id WHERE ci.combo_id=i.menu_item_id AND ci.tenant_id=i.tenant_id),'[]'::jsonb)||"
            : "";
        await using(var lines=Sql("INSERT INTO public.restaurant_kot_lines(ticket_id,order_id,order_item_id,tenant_id,outlet_id,item_name,variant_name,quantity,notes,modifiers) SELECT t.id,i.order_id,i.id,i.tenant_id,i.outlet_id,i.item_name,i.variant_name,i.quantity,i.notes,"+contents+"COALESCE((SELECT jsonb_agg(jsonb_build_object('groupName',x.group_name,'optionName',x.option_name) ORDER BY x.id) FROM public.restaurant_order_item_modifiers x WHERE x.order_item_id=i.id AND x.tenant_id=i.tenant_id AND x.outlet_id=i.outlet_id AND x.modifier_option_id IS DISTINCT FROM i.menu_item_id),'[]'::jsonb) FROM public.restaurant_order_items i"+route+" JOIN public.restaurant_kot_tickets t ON t.order_id=i.order_id AND t.tenant_id=i.tenant_id AND t.outlet_id=i.outlet_id AND t.station_id=s.id WHERE "+scope))
            if(await lines.ExecuteNonQueryAsync(ct)!=count) return new(409,Error:"Incomplete dispatch.");
        await using(var events=Sql("INSERT INTO public.restaurant_kot_events(ticket_id,order_id,tenant_id,outlet_id,version,event_type,actor_id) SELECT id,order_id,tenant_id,outlet_id,0,'queued',@actor FROM public.restaurant_kot_tickets WHERE order_id=@order AND tenant_id=@tenant AND outlet_id=@outlet"))
            if(await events.ExecuteNonQueryAsync(ct)!=stationCount) return new(409,Error:"Incomplete dispatch audit.");
        var result=await Read();
        if(result.Count!=stationCount) return new(409,Error:"Incomplete dispatch result.");
        return new(201,result);
    }
}
