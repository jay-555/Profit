using HospitalityOS.Domain.Constants;
using HospitalityOS.Application.Abstractions.Tenancy;
using Microsoft.Extensions.Configuration;
using Npgsql;
namespace HospitalityOS.Infrastructure.Persistence;
public sealed partial class OrderRepository(IConfiguration configuration) : IOrderRepository
{
    public Task<OrderResult> CreateAsync(Guid tenant,Guid outlet,Guid actor,Guid session,Guid order,CancellationToken ct,bool requireNoDraft=false)
        => Execute(tenant,outlet,actor,order,session,null,null,"create",ct,requireNoDraft);
    public Task<OrderResult> ReadAsync(Guid tenant,Guid outlet,Guid actor,Guid order,CancellationToken ct)
        => Execute(tenant,outlet,actor,order,null,null,null,"read",ct);
    public Task<OrderResult> CancelAsync(Guid tenant,Guid outlet,Guid actor,Guid order,long version,string reason,CancellationToken ct)
        => Execute(tenant,outlet,actor,order,null,version,reason,"cancel",ct);
    private async Task<OrderResult> Execute(Guid tenant,Guid outlet,Guid actor,Guid order,Guid? session,long? version,string? reason,string action,CancellationToken ct,bool requireNoDraft=false)
    {
        if(order==Guid.Empty || (action=="create" && (session is null || session==Guid.Empty)) ||
            (action=="cancel" && (version is null or <0)))
            return new(400,Error:"Invalid order, session, version or cancellation reason.");
        if(action=="cancel"){
            if(!OrderCancellationRules.TryNormalize(reason,out var normalized))
                return new(400,Error:"Cancellation reason must contain 1–500 characters without control characters.");
            reason=normalized;
        }
        try {
            await using var c=new NpgsqlConnection(configuration.GetConnectionString("DefaultConnection") ?? throw new InvalidOperationException("Missing database connection"));
            await c.OpenAsync(ct); await using var tx=await c.BeginTransactionAsync(ct);
            await LiveDiningRepository.Authorize(c,tx,tenant,outlet,actor,action switch {
                "create" => Permissions.OrdersCreate, "cancel" => Permissions.OrdersCancel, _ => Permissions.OrdersRead
            },ct);
            if(action!="read") await LiveDiningRepository.LockOutlet(c,tx,tenant,outlet,actor,ct);
            NpgsqlCommand Sql(string sql){
                var cmd=new NpgsqlCommand(sql,c,tx);
                cmd.Parameters.AddWithValue("tenant",tenant);cmd.Parameters.AddWithValue("outlet",outlet);
                cmd.Parameters.AddWithValue("actor",actor);cmd.Parameters.AddWithValue("order",order);
                return cmd;
            }
            async Task<OrderHeader?> Read(){
                await using var cmd=Sql("SELECT id,session_id,status,currency,version FROM public.restaurant_orders WHERE id=@order AND tenant_id=@tenant AND outlet_id=@outlet"+(action=="read"?"":" FOR UPDATE"));
                await using var rd=await cmd.ExecuteReaderAsync(ct);
                return await rd.ReadAsync(ct)?new(rd.GetGuid(0),rd.GetGuid(1),rd.GetString(2),rd.GetString(3),rd.GetInt64(4)):null;
            }
            var current=await Read();
            if(action=="read") { await tx.CommitAsync(ct); return current is null?new(404):new(200,current); }
            if(action=="create" && current is not null){
                // A client-generated order UUID is the retry key. Only the original actor/session may replay.
                await using var replay=Sql("SELECT 1 FROM public.restaurant_orders WHERE id=@order AND tenant_id=@tenant AND outlet_id=@outlet AND created_by=@actor AND session_id=@session");
                replay.Parameters.AddWithValue("session",session!.Value);
                if(await replay.ExecuteScalarAsync(ct) is null) return new(409,Error:"Order identity conflict.");
                await tx.CommitAsync(ct);return new(200,current);
            }
            if(action=="cancel" && current is null) return new(404);
            var sessionId=session??current!.SessionId;
            await using(var active=Sql("SELECT 1 FROM public.dining_sessions WHERE id=@session AND tenant_id=@tenant AND outlet_id=@outlet AND closed_at IS NULL FOR UPDATE")){
                active.Parameters.AddWithValue("session",sessionId);
                if(await active.ExecuteScalarAsync(ct) is null) return new(409,Error:"No active scoped dining session.");
            }
            if(action=="create"){
                if(requireNoDraft){
                    await using var existing=Sql("SELECT 1 FROM public.restaurant_orders WHERE tenant_id=@tenant AND outlet_id=@outlet AND session_id=@session AND status='draft' LIMIT 1");
                    existing.Parameters.AddWithValue("session",sessionId);
                    if(await existing.ExecuteScalarAsync(ct) is not null)return new(409,Error:"A draft already exists. Refresh and review existing orders before starting another cart.");
                }
                await using var insert=Sql("INSERT INTO public.restaurant_orders(id,tenant_id,outlet_id,session_id,created_by) VALUES(@order,@tenant,@outlet,@session,@actor)");
                insert.Parameters.AddWithValue("session",sessionId);await insert.ExecuteNonQueryAsync(ct);
            } else {
                if(current!.Version!=version) return new(409,Error:"Order version conflict.");
                // Confirmed cancellation requires coordinated downstream compensation.
                // No configuration switch or missing downstream table can authorize it.
                if(current.Status=="confirmed")
                    return new(409,Error:"Confirmed order cancellation is unavailable until kitchen and checkout safeguards are implemented.");
                if(!OrderLifecycle.CanCancel(current.Status)) return new(409,Error:"Cancellation is not allowed for this order status.");
                await using var update=Sql("UPDATE public.restaurant_orders SET status='cancelled',version=version+1,updated_at=now() WHERE id=@order AND tenant_id=@tenant AND outlet_id=@outlet AND version=@version AND status='draft'");
                update.Parameters.AddWithValue("version",version!.Value);
                if(await update.ExecuteNonQueryAsync(ct)!=1) return new(409,Error:"Order version conflict.");
            }
            var result=await Read() ?? throw new InvalidOperationException("Order write did not return a row.");
            await using(var evt=Sql("INSERT INTO public.restaurant_order_events(order_id,tenant_id,outlet_id,version,event_type,actor_id,reason) VALUES(@order,@tenant,@outlet,@version,@event,@actor,@reason)")){
                evt.Parameters.AddWithValue("version",result.Version);evt.Parameters.AddWithValue("event",action=="create"?"created":"cancelled");
                evt.Parameters.AddWithValue("reason",NpgsqlTypes.NpgsqlDbType.Text,(object?)reason??DBNull.Value);
                await evt.ExecuteNonQueryAsync(ct);
            }
            await tx.CommitAsync(ct);return new(action=="create"?201:200,result);
        } catch(PostgresException e) when(e.SqlState==PostgresErrorCodes.UndefinedTable){return new(503,Error:"Order schema unavailable.");}
          catch(PostgresException e) when(e.SqlState==PostgresErrorCodes.UniqueViolation || e.SqlState==PostgresErrorCodes.DeadlockDetected || e.SqlState==PostgresErrorCodes.SerializationFailure){return new(409,Error:"Concurrent order conflict.");}
    }
}
