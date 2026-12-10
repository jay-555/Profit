using HospitalityOS.Application.Billing;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using Microsoft.Extensions.Configuration;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;
public sealed partial class BillingRepository
{
    public async Task<BillingResult<OrderSettlement>> CompleteAsync(BillingScope scope,Guid orderId,long expectedVersion,CancellationToken ct)
    {
        BillingResult<OrderSettlement> Fail(BillingOutcome outcome,string code)=>new(outcome,ErrorCode:code);
        if(orderId==Guid.Empty||expectedVersion<0||expectedVersion==long.MaxValue)return Fail(BillingOutcome.Invalid,"invalid_settlement_request");
        try{
            var cs=configuration.GetConnectionString("DefaultConnection");
            if(string.IsNullOrWhiteSpace(cs))return Fail(BillingOutcome.Unavailable,"billing_storage_unavailable");
            await using var c=new NpgsqlConnection(cs);await c.OpenAsync(ct);
            await using var tx=await c.BeginTransactionAsync(ct);
            await LiveDiningRepository.Authorize(c,tx,scope.TenantId,scope.OutletId,scope.ActorId,Permissions.BillingCheckout,ct);
            await LiveDiningRepository.Authorize(c,tx,scope.TenantId,scope.OutletId,scope.ActorId,Permissions.PaymentsCollect,ct);
            await LiveDiningRepository.Authorize(c,tx,scope.TenantId,scope.OutletId,scope.ActorId,Permissions.BillingRead,ct);
            await LiveDiningRepository.Authorize(c,tx,scope.TenantId,scope.OutletId,scope.ActorId,Permissions.OrdersUpdate,ct);
            await LiveDiningRepository.LockOutlet(c,tx,scope.TenantId,scope.OutletId,scope.ActorId,ct);
            NpgsqlCommand Sql(string statement,params (string,object)[] args){
                var cmd=new NpgsqlCommand(statement,c,tx);
                cmd.Parameters.AddWithValue("tenant",scope.TenantId);cmd.Parameters.AddWithValue("outlet",scope.OutletId);
                cmd.Parameters.AddWithValue("order",orderId);cmd.Parameters.AddWithValue("actor",scope.ActorId);
                foreach(var (name,value) in args)cmd.Parameters.AddWithValue(name,value);
                return cmd;
            }
            const string scoped="tenant_id=@tenant AND outlet_id=@outlet";
            Guid session;long version;string status;
            await using(var cmd=Sql("SELECT session_id,version,status,currency FROM public.restaurant_orders WHERE "+scoped+" AND id=@order FOR UPDATE"))
            await using(var rd=await cmd.ExecuteReaderAsync(ct)){
                if(!await rd.ReadAsync(ct))return Fail(BillingOutcome.NotFound,"order_not_found");
                session=rd.GetGuid(0);version=rd.GetInt64(1);status=rd.GetString(2);
                if(rd.GetString(3)!="INR")return Fail(BillingOutcome.Conflict,"order_not_eligible");
            }
            var replay=status=="completed"&&version==expectedVersion+1;
            if(!replay&&(status!="confirmed"||version!=expectedVersion))return Fail(BillingOutcome.Conflict,"order_not_eligible");
            Guid bill;long total;
            await using(var cmd=Sql("SELECT id,total_minor,status,currency FROM public.restaurant_bills WHERE "+scoped+" AND order_id=@order FOR UPDATE"))
            await using(var rd=await cmd.ExecuteReaderAsync(ct)){
                if(!await rd.ReadAsync(ct))return Fail(BillingOutcome.Conflict,"bill_not_eligible");
                bill=rd.GetGuid(0);total=rd.GetInt64(1);
                if(total<=0||rd.GetString(2)!="paid"||rd.GetString(3)!="INR")return Fail(BillingOutcome.Conflict,"bill_not_eligible");
            }
            await using(var cmd=Sql("SELECT COALESCE(sum(amount_minor),0)=@total FROM public.restaurant_bill_payments WHERE "+scoped+" AND bill_id=@bill",("bill",bill),("total",total)))
                if(await cmd.ExecuteScalarAsync(ct) is not true)return Fail(BillingOutcome.Conflict,"payment_not_verified");
            if(replay){
                await using var evt=Sql("SELECT 1 FROM public.restaurant_order_events WHERE "+scoped+" AND order_id=@order AND version=@version AND event_type='completed'",("version",version));
                if(await evt.ExecuteScalarAsync(ct) is null)return Fail(BillingOutcome.Conflict,"order_not_eligible");
                return new(BillingOutcome.Success,new(orderId,bill,version,"completed"));
            }
            await using(var cmd=Sql("SELECT 1 FROM public.dining_sessions WHERE "+scoped+" AND id=@session AND closed_at IS NULL FOR UPDATE",("session",session)))
                if(await cmd.ExecuteScalarAsync(ct) is null)return Fail(BillingOutcome.Conflict,"order_not_eligible");
            await using(var cmd=Sql("""
                SELECT EXISTS(SELECT 1 FROM public.restaurant_kot_tickets WHERE tenant_id=@tenant AND outlet_id=@outlet AND order_id=@order)
                AND NOT EXISTS(SELECT 1 FROM public.restaurant_kot_tickets WHERE tenant_id=@tenant AND outlet_id=@outlet AND order_id=@order AND status<>'served')
                AND NOT EXISTS(SELECT 1 FROM public.restaurant_order_items i WHERE i.tenant_id=@tenant AND i.outlet_id=@outlet AND i.order_id=@order AND NOT EXISTS(SELECT 1 FROM public.restaurant_kot_lines l WHERE l.order_item_id=i.id AND l.order_id=i.order_id AND l.tenant_id=i.tenant_id AND l.outlet_id=i.outlet_id))
                """))
                if(await cmd.ExecuteScalarAsync(ct) is not true)return Fail(BillingOutcome.Conflict,"kitchen_not_eligible");
            await using(var cmd=Sql("UPDATE public.restaurant_orders SET status='completed',version=version+1,updated_at=now() WHERE "+scoped+" AND id=@order AND status='confirmed' AND version=@version",("version",version)))
                if(await cmd.ExecuteNonQueryAsync(ct)!=1)return Fail(BillingOutcome.Conflict,"order_not_eligible");
            await using(var cmd=Sql("INSERT INTO public.restaurant_order_events(order_id,tenant_id,outlet_id,version,event_type,actor_id) VALUES(@order,@tenant,@outlet,@version,'completed',@actor)",("version",version+1)))
                await cmd.ExecuteNonQueryAsync(ct);
            await tx.CommitAsync(ct);return new(BillingOutcome.Success,new(orderId,bill,version+1,"completed"));
        }catch(LiveDiningAccessException){return Fail(BillingOutcome.Forbidden,"access_denied");}
        catch(PostgresException e) when(e.SqlState is PostgresErrorCodes.UniqueViolation or PostgresErrorCodes.SerializationFailure or PostgresErrorCodes.DeadlockDetected){return Fail(BillingOutcome.Conflict,"concurrent_change");}
        catch(NpgsqlException){return Fail(BillingOutcome.Unavailable,"billing_storage_unavailable");}
    }
}
