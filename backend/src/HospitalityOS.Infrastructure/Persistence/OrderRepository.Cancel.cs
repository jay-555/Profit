using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using Microsoft.Extensions.Configuration;
using Npgsql;
namespace HospitalityOS.Infrastructure.Persistence;

/// <summary>Cancelling one sent item, or part of its quantity, with a reason and (once cooking has started) a manager's approval.</summary>
public sealed partial class OrderRepository
{
    public async Task<CancelItemResult> CancelItemAsync(Guid tenant,Guid outlet,Guid actor,Guid item,CancelItemRequest request,CancellationToken ct)
    {
        if(item==Guid.Empty) return new(400,Error:"An item is required.",Code:"invalid_cancel");
        if(CancelRules.Problem(request) is { } problem) return new(400,Error:problem,Code:"invalid_cancel");
        try{
            await using var c=new NpgsqlConnection(configuration.GetConnectionString("DefaultConnection")??throw new InvalidOperationException("Missing database connection"));
            await c.OpenAsync(ct);
            await using var tx=await c.BeginTransactionAsync(System.Data.IsolationLevel.ReadCommitted,ct);
            await LiveDiningRepository.Authorize(c,tx,tenant,outlet,actor,Permissions.OrdersUpdate,ct);
            await LiveDiningRepository.LockOutlet(c,tx,tenant,outlet,actor,ct);
            NpgsqlCommand Sql(string sql){
                var cmd=Scoped(c,tx,tenant,outlet,sql);
                cmd.Parameters.AddWithValue("item",item);cmd.Parameters.AddWithValue("actor",actor);cmd.Parameters.AddWithValue("operation",request.OperationId);
                return cmd;
            }

            // A retried request returns the first answer; the same cancel id with different details is refused.
            await using(var prior=Sql("""
                SELECT c.order_item_id,c.quantity,c.reason_code,c.outcome,o.session_id
                FROM public.restaurant_order_item_cancellations c JOIN public.restaurant_orders o ON o.id=c.order_id AND o.tenant_id=c.tenant_id AND o.outlet_id=c.outlet_id
                WHERE c.tenant_id=@tenant AND c.outlet_id=@outlet AND c.operation_id=@operation
                """))
            await using(var rd=await prior.ExecuteReaderAsync(ct)){
                if(await rd.ReadAsync(ct)){
                    if(rd.GetGuid(0)!=item || rd.GetInt32(1)!=request.Quantity || rd.GetString(2)!=request.ReasonCode || rd.GetString(3)!=request.Outcome)
                        return new(409,Error:"This cancel id was already used for a different cancel.",Code:"operation_conflict");
                    var session=rd.GetGuid(4);
                    await rd.CloseAsync();
                    var replay=await ReadTicket(c,tx,tenant,outlet,session,ct);
                    await tx.CommitAsync(ct);
                    return new(200,replay,Replayed:true);
                }
            }

            Guid order,sessionId;string orderStatus;int quantity,charged;bool voided;Guid? ticketId;string kitchen;long ticketVersion;
            await using(var load=Sql("""
                SELECT i.order_id,o.session_id,o.status,i.quantity,i.voided_at IS NOT NULL,t.id,coalesce(t.status,'queued'),coalesce(t.version,0),
                    coalesce((SELECT sum(x.quantity) FROM public.restaurant_order_item_cancellations x WHERE x.order_item_id=i.id AND x.outcome='charge'),0)::int
                FROM public.restaurant_order_items i
                JOIN public.restaurant_orders o ON o.id=i.order_id AND o.tenant_id=i.tenant_id AND o.outlet_id=i.outlet_id
                LEFT JOIN public.restaurant_kot_lines l ON l.order_item_id=i.id AND l.order_id=i.order_id
                LEFT JOIN public.restaurant_kot_tickets t ON t.id=l.ticket_id AND t.order_id=l.order_id
                WHERE i.id=@item AND i.tenant_id=@tenant AND i.outlet_id=@outlet FOR UPDATE OF i
                """))
            await using(var rd=await load.ExecuteReaderAsync(ct)){
                if(!await rd.ReadAsync(ct)) return new(404,Error:"Item not found.",Code:"not_found");
                order=rd.GetGuid(0);sessionId=rd.GetGuid(1);orderStatus=rd.GetString(2);quantity=rd.GetInt32(3);voided=rd.GetBoolean(4);
                ticketId=rd.IsDBNull(5)?null:rd.GetGuid(5);kitchen=rd.GetString(6);ticketVersion=rd.GetInt64(7);charged=rd.GetInt32(8);
            }
            if(orderStatus=="completed") return new(409,Error:"The bill is already printed, so dishes cannot be cancelled. A cashier can make a bill correction or a sales return.",Code:"bill_issued");
            if(orderStatus!="confirmed") return new(409,Error:"This item can no longer be cancelled.",Code:"not_cancellable");
            await using(var open=Sql("SELECT 1 FROM public.dining_sessions WHERE id=@session AND tenant_id=@tenant AND outlet_id=@outlet AND closed_at IS NULL FOR UPDATE")){
                open.Parameters.AddWithValue("session",sessionId);
                if(await open.ExecuteScalarAsync(ct) is null) return new(409,Error:"This table is closed.",Code:"session_closed");
            }
            if(await BillIssued(c,tx,tenant,outlet,sessionId,ct))
                return new(409,Error:"The bill is already printed, so dishes cannot be cancelled. A cashier can make a bill correction or a sales return.",Code:"bill_issued");
            var available=quantity-charged;
            if(voided || available<1) return new(409,Error:"This item is already cancelled.",Code:"already_cancelled");
            if(request.Quantity>available) return new(400,Error:$"Only {available} left to cancel.",Code:"invalid_cancel");
            if(!CancelRules.NeedsManager(kitchen) && request.Outcome=="charge")
                return new(400,Error:"Cooking has not started, so there is nothing to charge.",Code:"invalid_cancel");

            Guid? approvedBy=null;
            if(CancelRules.NeedsManager(kitchen)){
                if(await Allowed(actor,Permissions.OrdersCancel)) approvedBy=actor;
                else if(request.ApprovedBy is { } approver){
                    if(!await Allowed(approver,Permissions.OrdersCancel)) return new(403,Error:"That approver cannot cancel orders in this outlet.",Code:"approval_invalid");
                    approvedBy=approver;
                }else return new(403,Error:"A manager must approve this cancel because cooking has started.",Code:"approval_required");
            }

            await using(var apply=Sql(request.Outcome=="charge"
                ? "SELECT 1"
                : request.Quantity==quantity
                    ? "UPDATE public.restaurant_order_items SET voided_at=now() WHERE id=@item AND tenant_id=@tenant AND outlet_id=@outlet AND voided_at IS NULL"
                    : "UPDATE public.restaurant_order_items SET quantity=quantity-@cancelled WHERE id=@item AND tenant_id=@tenant AND outlet_id=@outlet AND voided_at IS NULL")){
                apply.Parameters.AddWithValue("cancelled",request.Quantity);
                if(request.Outcome=="charge") await apply.ExecuteScalarAsync(ct);
                else if(await apply.ExecuteNonQueryAsync(ct)!=1) return new(409,Error:"This item changed. Refresh and try again.",Code:"not_cancellable");
            }
            await using(var record=Sql("""
                INSERT INTO public.restaurant_order_item_cancellations(tenant_id,outlet_id,order_id,order_item_id,operation_id,quantity,quantity_before,reason_code,note,kitchen_status,outcome,requested_by,approved_by)
                VALUES(@tenant,@outlet,@order,@item,@operation,@quantity,@before,@reason,@note,@kitchen,@outcome,@actor,@approved)
                """)){
                record.Parameters.AddWithValue("order",order);record.Parameters.AddWithValue("quantity",request.Quantity);record.Parameters.AddWithValue("before",quantity);
                record.Parameters.AddWithValue("reason",request.ReasonCode);record.Parameters.AddWithValue("note",NpgsqlTypes.NpgsqlDbType.Text,(object?)request.Note?.Trim()??DBNull.Value);
                record.Parameters.AddWithValue("kitchen",kitchen);record.Parameters.AddWithValue("outcome",request.Outcome);
                record.Parameters.AddWithValue("approved",NpgsqlTypes.NpgsqlDbType.Uuid,(object?)approvedBy??DBNull.Value);
                await record.ExecuteNonQueryAsync(ct);
            }

            if(ticketId is { } ticket){
                // The kitchen gets a CANCELLED slip, and a ticket with nothing left to cook is closed so it stops blocking the bill.
                await using(var slip=Sql("INSERT INTO public.restaurant_kot_print_jobs(id,tenant_id,outlet_id,ticket_id,operation_id,status,created_by,kind) VALUES(gen_random_uuid(),@tenant,@outlet,@ticket,@operation,'queued',@actor,'cancelled')")){
                    slip.Parameters.AddWithValue("ticket",ticket);
                    await slip.ExecuteNonQueryAsync(ct);
                }
                await using var live=Sql("""
                    SELECT count(*) FROM public.restaurant_kot_lines l JOIN public.restaurant_order_items i ON i.id=l.order_item_id
                    WHERE l.ticket_id=@ticket AND i.voided_at IS NULL
                      AND i.quantity>coalesce((SELECT sum(x.quantity) FROM public.restaurant_order_item_cancellations x WHERE x.order_item_id=i.id AND x.outcome='charge'),0)
                    """);
                live.Parameters.AddWithValue("ticket",ticket);
                var remaining=(long)(await live.ExecuteScalarAsync(ct))!;
                if(remaining==0 && await TicketIsOpen(ticket)){
                    await using var close=Sql("UPDATE public.restaurant_kot_tickets SET status='served',version=version+1 WHERE id=@ticket AND tenant_id=@tenant AND outlet_id=@outlet AND status<>'served' AND version=@version");
                    close.Parameters.AddWithValue("ticket",ticket);close.Parameters.AddWithValue("version",ticketVersion);
                    if(await close.ExecuteNonQueryAsync(ct)==1){
                        await using var evt=Sql("INSERT INTO public.restaurant_kot_events(ticket_id,order_id,tenant_id,outlet_id,version,event_type,actor_id) VALUES(@ticket,@order,@tenant,@outlet,@version,'served',@actor)");
                        evt.Parameters.AddWithValue("ticket",ticket);evt.Parameters.AddWithValue("order",order);evt.Parameters.AddWithValue("version",ticketVersion+1);
                        await evt.ExecuteNonQueryAsync(ct);
                    }
                }
            }
            // A round with every dish cancelled and nothing charged is cancelled too. Left confirmed, it blocks the whole table:
            // the bill refuses a round with no dishes, and a table with nothing to bill could not be freed.
            await using(var empty=Sql("""
                WITH gone AS (
                  UPDATE public.restaurant_orders o SET status='cancelled',version=o.version+1,updated_at=now()
                  WHERE o.session_id=@session AND o.tenant_id=@tenant AND o.outlet_id=@outlet AND o.status='confirmed'
                    AND NOT EXISTS(SELECT 1 FROM public.restaurant_order_items i WHERE i.order_id=o.id AND i.voided_at IS NULL)
                  RETURNING o.id,o.version
                )
                INSERT INTO public.restaurant_order_events(order_id,tenant_id,outlet_id,version,event_type,actor_id,reason)
                SELECT id,@tenant,@outlet,version,'cancelled',@actor,'Every item was cancelled' FROM gone
                """)){
                empty.Parameters.AddWithValue("session",sessionId);
                await empty.ExecuteNonQueryAsync(ct);
            }
            var view=await ReadTicket(c,tx,tenant,outlet,sessionId,ct);
            await tx.CommitAsync(ct);
            return new(201,view);

            async Task<bool> Allowed(Guid person,string permission){
                await tx.SaveAsync("cancel_perm",ct);
                try{await LiveDiningRepository.Authorize(c,tx,tenant,outlet,person,permission,ct);await tx.ReleaseAsync("cancel_perm",ct);return true;}
                catch(LiveDiningAccessException){await tx.RollbackAsync("cancel_perm",ct);return false;}
            }
            async Task<bool> TicketIsOpen(Guid ticket){
                await using var s=Sql("SELECT status<>'served' FROM public.restaurant_kot_tickets WHERE id=@ticket AND tenant_id=@tenant AND outlet_id=@outlet");
                s.Parameters.AddWithValue("ticket",ticket);
                return await s.ExecuteScalarAsync(ct) is true;
            }
        }catch(PostgresException e) when(e.SqlState==PostgresErrorCodes.UndefinedTable || e.SqlState==PostgresErrorCodes.UndefinedColumn){return new(503,Error:"Order schema unavailable.");}
         catch(PostgresException e) when(e.SqlState==PostgresErrorCodes.UniqueViolation || e.SqlState==PostgresErrorCodes.DeadlockDetected || e.SqlState==PostgresErrorCodes.SerializationFailure){return new(409,Error:"Another change happened at the same moment. Try again.",Code:"not_cancellable");}
    }
}
