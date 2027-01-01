using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using Microsoft.Extensions.Configuration;
using Npgsql;
using NpgsqlTypes;
namespace HospitalityOS.Infrastructure.Persistence;

/// <summary>
/// The table ticket: one call to send a round (order, items, confirmation, kitchen tickets and optional
/// print jobs in a single transaction) and one call to read everything sent on a session.
/// </summary>
public sealed partial class OrderRepository : IDiningTicketRepository
{
    public Task<SendRoundResult> SendRoundAsync(Guid tenant,Guid outlet,Guid actor,Guid session,SendRoundRequest request,CancellationToken ct)
        => SendCoreAsync(tenant,outlet,actor,session,null,request,ct);

    /// <summary>Sends a round to a table. A free table is opened (1 guest) in the same transaction; a running table is reused.</summary>
    public Task<SendRoundResult> OpenAndSendRoundAsync(Guid tenant,Guid outlet,Guid actor,Guid table,SendRoundRequest request,CancellationToken ct)
        => SendCoreAsync(tenant,outlet,actor,Guid.Empty,table,request,ct);

    private async Task<SendRoundResult> SendCoreAsync(Guid tenant,Guid outlet,Guid actor,Guid session,Guid? table,SendRoundRequest request,CancellationToken ct)
    {
        if(table is null && session==Guid.Empty) return new(400,Error:"A table or takeaway visit is required.",Code:"invalid_round");
        if(table==Guid.Empty) return new(400,Error:"A table is required.",Code:"invalid_round");
        if(SendRoundRules.Problem(request) is { } problem) return new(400,Error:problem,Code:"invalid_round");
        return await InSendTransactionAsync(tenant,outlet,actor,async(c,tx)=>{
            if(request.Lines.Any(SendRoundRules.IsOpenItem))
                await LiveDiningRepository.Authorize(c,tx,tenant,outlet,actor,Permissions.OrdersOpenItem,ct);
            await CatalogTransactionLock.AcquireWithOutlet(c,tx,tenant,outlet,ct);
            return await SendInTransactionAsync(c,tx,tenant,outlet,actor,session,table,request,ct);
        },ct);
    }

    /// <summary>Runs a send for staff who may order and use the kitchen. It is saved only when the send succeeds; any refusal leaves nothing behind.</summary>
    private async Task<SendRoundResult> InSendTransactionAsync(Guid tenant,Guid outlet,Guid actor,Func<NpgsqlConnection,NpgsqlTransaction,Task<SendRoundResult>> send,CancellationToken ct)
    {
        try{
            await using var c=new NpgsqlConnection(configuration.GetConnectionString("DefaultConnection")??throw new InvalidOperationException("Missing database connection"));
            await c.OpenAsync(ct);
            await using var tx=await c.BeginTransactionAsync(System.Data.IsolationLevel.ReadCommitted,ct);
            await LiveDiningRepository.AuthorizeAll(c,tx,tenant,outlet,actor,[Permissions.OrdersCreate,Permissions.KotCreate],ct);
            var result=await send(c,tx);
            if(result.StatusCode is 200 or 201) await tx.CommitAsync(ct);
            return result;
        }catch(PostgresException e) when(e.SqlState==PostgresErrorCodes.UndefinedTable){return new(503,Error:"Order schema unavailable.");}
         catch(PostgresException e) when(e.SqlState is PostgresErrorCodes.UndefinedColumn or PostgresErrorCodes.NotNullViolation){return new(503,Error:"Open items need a database update.");}
         catch(PostgresException e) when(e.SqlState==PostgresErrorCodes.UniqueViolation || e.SqlState==PostgresErrorCodes.DeadlockDetected || e.SqlState==PostgresErrorCodes.SerializationFailure){return new(409,Error:$"Another send happened at the same moment. Send again. (database {e.SqlState} {e.ConstraintName ?? e.TableName})",Code:"round_conflict");}
    }

    /// <summary>Opens the table if needed and sends the round. The caller holds the catalog and outlet locks and commits.</summary>
    private async Task<SendRoundResult> SendInTransactionAsync(NpgsqlConnection c,NpgsqlTransaction tx,Guid tenant,Guid outlet,Guid actor,Guid session,Guid? table,SendRoundRequest request,CancellationToken ct,string reason="sent_round")
    {
        var order=request.RoundId;
        if(table is not null){
            // A retry of a round that already landed goes back to its own session, even if the table has been freed since.
            await using(var prior=Scoped(c,tx,tenant,outlet,"SELECT session_id FROM public.restaurant_orders WHERE id=@order AND tenant_id=@tenant AND outlet_id=@outlet")){
                prior.Parameters.AddWithValue("order",order);
                if(await prior.ExecuteScalarAsync(ct) is Guid landed) session=landed;
            }
        }
        if(table is { } tableId && session==Guid.Empty){
            await LiveDiningRepository.Authorize(c,tx,tenant,outlet,actor,Permissions.TablesRead,ct);
            var consolidated=LiveDiningRepository.TableBillOpening(configuration,tenant,outlet);
            var ensured=await LiveDiningRepository.EnsureTableSessionAsync(c,tx,tenant,outlet,actor,tableId,consolidated,ct);
            if(ensured.Code is not null) return new(ensured.Code=="table_not_found"?404:409,Error:ensured.Error,Code:ensured.Code);
            session=ensured.Session;
        }
        NpgsqlCommand Sql(string sql){
            var cmd=Scoped(c,tx,tenant,outlet,sql);
            cmd.Parameters.AddWithValue("order",order);cmd.Parameters.AddWithValue("session",session);cmd.Parameters.AddWithValue("actor",actor);
            return cmd;
        }
        NpgsqlBatchCommand Step(string sql){
            var cmd=new NpgsqlBatchCommand(sql);
            cmd.Parameters.AddWithValue("tenant",tenant);cmd.Parameters.AddWithValue("outlet",outlet);
            cmd.Parameters.AddWithValue("order",order);cmd.Parameters.AddWithValue("session",session);cmd.Parameters.AddWithValue("actor",actor);
            return cmd;
        }
        NpgsqlBatchCommand EventStep(long version,string type,string? reason){
            var cmd=Step(EventSql);
            cmd.Parameters.AddWithValue("version",version);cmd.Parameters.AddWithValue("event",type);
            cmd.Parameters.AddWithValue("reason",NpgsqlDbType.Text,(object?)reason??DBNull.Value);
            return cmd;
        }

        var existing=await LoadHeader(c,tx,tenant,outlet,order,true,ct);
        if(existing is not null){
            // The round id is the retry key: only the same person, table and items count as a retry.
            await using(var owner=Sql("SELECT 1 FROM public.restaurant_orders WHERE id=@order AND tenant_id=@tenant AND outlet_id=@outlet AND created_by=@actor AND session_id=@session")){
                if(await owner.ExecuteScalarAsync(ct) is null) return new(409,Error:"This round id is already used.",Code:"round_conflict");
            }
            // A round whose dishes were all cancelled since was still sent: a late retry must not send it again.
            if(existing.Status is not ("confirmed" or "completed" or "cancelled") || await StoredFingerprint(c,tx,tenant,outlet,order,ct)!=SendRoundRules.Fingerprint(request.Lines))
                return new(409,Error:"This round id was already sent with different items.",Code:"round_conflict");
            if(await OpenPriceDiffers(c,tx,tenant,outlet,order,request.Lines,ct))
                return new(409,Error:"This round id was already sent with a different price.",Code:"round_conflict");
            var replay=await ReadTicket(c,tx,tenant,outlet,session,ct);
            return new(200,replay,Replayed:true);
        }

        // Lock the open session, check for an issued bill and find the open price dishes: three statements in order, one round trip.
        var openPriceDishes=new HashSet<Guid>();
        await using(var check=new NpgsqlBatch(c,tx)){
            check.BatchCommands.Add(Step("SELECT 1 FROM public.dining_sessions WHERE id=@session AND tenant_id=@tenant AND outlet_id=@outlet AND closed_at IS NULL FOR UPDATE"));
            check.BatchCommands.Add(Step(BillIssuedSql));
            var open=Step($"SELECT m.id FROM public.menu_items m WHERE m.tenant_id=@tenant AND m.id=ANY(@dishes) AND {IsOpenPriceSql}");
            open.Parameters.AddWithValue("dishes",request.Lines.Where(l=>!SendRoundRules.IsOpenItem(l)).Select(l=>l.MenuItemId).Distinct().ToArray());
            check.BatchCommands.Add(open);
            await using var rd=await check.ExecuteReaderAsync(ct);
            if(!await rd.ReadAsync(ct)) return new(409,Error:"This table is closed.",Code:"session_closed");
            await rd.NextResultAsync(ct);await rd.ReadAsync(ct);
            if(rd.GetBoolean(0)) return new(409,Error:"The bill for this table is already issued. Ask the cashier before adding items.",Code:"bill_issued");
            await rd.NextResultAsync(ct);
            while(await rd.ReadAsync(ct)) openPriceDishes.Add(rd.GetGuid(0));
        }
        if(!SendRoundRules.TryApplyOpenPrices(request.Lines,openPriceDishes,out var lines))
            return new(400,Error:"Enter a price above zero for each open price dish, then send again.",Code:"price_required");

        await using(var created=new NpgsqlBatch(c,tx)){
            created.BatchCommands.Add(Step("INSERT INTO public.restaurant_orders(id,tenant_id,outlet_id,session_id,created_by) VALUES(@order,@tenant,@outlet,@session,@actor)"));
            created.BatchCommands.Add(EventStep(0,"created",null));
            await created.ExecuteNonQueryAsync(ct);
        }
        if(await InsertLineSnapshotsAsync(c,tx,tenant,outlet,order,lines,ct) is { } error)
            return new(409,Error:$"{error} Check the dish and send again.",Code:error.Contains("station",StringComparison.OrdinalIgnoreCase)?"no_station":error==UnavailableLine||error==InvalidModifiers||error==OpenPriceLine?"item_unavailable":"not_on_sale");
        var header=await LoadHeader(c,tx,tenant,outlet,order,true,ct)??throw new InvalidOperationException("Round was not saved.");
        var details=await Details(c,tx,tenant,outlet,header,ct);
        if(request.ExpectedSubtotal is { } expected && details.Subtotal!=expected)
            return new(409,Error:$"Prices changed. The new total for these items is {details.Subtotal:0.00}. Check and send again.",Code:"price_changed");

        await using(var confirm=new NpgsqlBatch(c,tx)){
            confirm.BatchCommands.Add(Step("UPDATE public.restaurant_orders SET status='confirmed',version=1,updated_at=now() WHERE id=@order AND tenant_id=@tenant AND outlet_id=@outlet AND status='draft' AND version=0"));
            confirm.BatchCommands.Add(EventStep(1,"confirmed",reason));
            await confirm.ExecuteNonQueryAsync(ct);
            // The event row is discarded with the transaction when the update missed.
            if(confirm.BatchCommands[0].RecordsAffected!=1) return new(409,Error:"This round changed while sending. Send again.",Code:"round_conflict");
        }

        var dispatch=await KotRepository.DispatchInTransactionAsync(c,tx,tenant,outlet,actor,order,order,1,ct);
        if(dispatch.StatusCode!=201 || dispatch.Tickets is null)
            return new(409,Error:dispatch.Error??"The kitchen ticket could not be created.",Code:"no_station");
        if(request.Print){
            foreach(var ticket in dispatch.Tickets){
                await using var job=Sql("INSERT INTO public.restaurant_kot_print_jobs(id,tenant_id,outlet_id,ticket_id,operation_id,status,created_by) VALUES(gen_random_uuid(),@tenant,@outlet,@ticket,@operation,'queued',@actor)");
                job.Parameters.AddWithValue("ticket",ticket.Id);
                job.Parameters.AddWithValue("operation",SendRoundRules.PrintOperationId(order,ticket.StationId));
                await job.ExecuteNonQueryAsync(ct);
            }
        }
        var ticketView=await ReadTicket(c,tx,tenant,outlet,session,ct);
        return new(201,ticketView);
    }

    /// <summary>Sends a table's older not-yet-sent items (made on the previous screens) to the kitchen in one step. Sending one that is already out answers 200 with the ticket.</summary>
    public async Task<SendRoundResult> SendDraftAsync(Guid tenant,Guid outlet,Guid actor,Guid session,Guid order,bool print,CancellationToken ct)
    {
        if(session==Guid.Empty || order==Guid.Empty) return new(400,Error:"A table and a round are required.");
        try{
            await using var c=new NpgsqlConnection(configuration.GetConnectionString("DefaultConnection")??throw new InvalidOperationException("Missing database connection"));
            await c.OpenAsync(ct);
            await using var tx=await c.BeginTransactionAsync(System.Data.IsolationLevel.ReadCommitted,ct);
            await LiveDiningRepository.AuthorizeAll(c,tx,tenant,outlet,actor,[Permissions.OrdersCreate,Permissions.KotCreate],ct);
            await CatalogTransactionLock.AcquireWithOutlet(c,tx,tenant,outlet,ct);
            NpgsqlCommand Sql(string sql){
                var cmd=Scoped(c,tx,tenant,outlet,sql);
                cmd.Parameters.AddWithValue("order",order);cmd.Parameters.AddWithValue("session",session);cmd.Parameters.AddWithValue("actor",actor);
                return cmd;
            }
            var header=await LoadHeader(c,tx,tenant,outlet,order,true,ct);
            if(header is null || header.SessionId!=session) return new(404,Error:"That round was not found on this table.",Code:"not_found");
            if(header.Status!="draft"){
                var again=await ReadTicket(c,tx,tenant,outlet,session,ct);
                await tx.CommitAsync(ct);
                return new(200,again,Replayed:true);
            }
            await using(var active=Sql("SELECT 1 FROM public.dining_sessions WHERE id=@session AND tenant_id=@tenant AND outlet_id=@outlet AND closed_at IS NULL FOR UPDATE")){
                if(await active.ExecuteScalarAsync(ct) is null) return new(409,Error:"This table is closed.",Code:"session_closed");
            }
            if(await BillIssued(c,tx,tenant,outlet,session,ct))
                return new(409,Error:"The bill for this table is already issued. Ask the cashier before sending items.",Code:"bill_issued");
            var details=await Details(c,tx,tenant,outlet,header,ct);
            if(!OrderLifecycle.CanConfirm(header.Status,details.Items.Count)) return new(409,Error:"There are no items to send.",Code:"empty");
            if(await DraftCatalogChanged(c,tx,tenant,outlet,order,ct))
                return new(409,Error:"Menu availability, price, tax category or required selections changed. Review and re-add affected items.",Code:"item_unavailable");
            await using(var confirm=Sql("UPDATE public.restaurant_orders SET status='confirmed',version=version+1,updated_at=now() WHERE id=@order AND tenant_id=@tenant AND outlet_id=@outlet AND status='draft' AND version=@version")){
                confirm.Parameters.AddWithValue("version",header.Version);
                if(await confirm.ExecuteNonQueryAsync(ct)!=1) return new(409,Error:"This round changed while sending. Check the table and send again.",Code:"round_conflict");
            }
            var newVersion=header.Version+1;
            await AddEvent(Sql,newVersion,"confirmed","sent_round",ct);
            var dispatch=await KotRepository.DispatchInTransactionAsync(c,tx,tenant,outlet,actor,order,order,newVersion,ct);
            if(dispatch.StatusCode!=201 || dispatch.Tickets is null)
                return new(409,Error:dispatch.Error??"The kitchen ticket could not be created.",Code:"no_station");
            if(print){
                foreach(var ticket in dispatch.Tickets){
                    await using var job=Sql("INSERT INTO public.restaurant_kot_print_jobs(id,tenant_id,outlet_id,ticket_id,operation_id,status,created_by) VALUES(gen_random_uuid(),@tenant,@outlet,@ticket,@operation,'queued',@actor)");
                    job.Parameters.AddWithValue("ticket",ticket.Id);
                    job.Parameters.AddWithValue("operation",SendRoundRules.PrintOperationId(order,ticket.StationId));
                    await job.ExecuteNonQueryAsync(ct);
                }
            }
            var view=await ReadTicket(c,tx,tenant,outlet,session,ct);
            await tx.CommitAsync(ct);
            return new(201,view);
        }catch(PostgresException e) when(e.SqlState==PostgresErrorCodes.UndefinedTable){return new(503,Error:"Order schema unavailable.");}
         catch(PostgresException e) when(e.SqlState==PostgresErrorCodes.UniqueViolation || e.SqlState==PostgresErrorCodes.DeadlockDetected || e.SqlState==PostgresErrorCodes.SerializationFailure){return new(409,Error:"Another send happened at the same moment. Check the table and send again.",Code:"round_conflict");}
    }

    /// <summary>Changes the guest count of a running table (1 up to the seats of its tables).</summary>
    public async Task<TicketResult> SetGuestsAsync(Guid tenant,Guid outlet,Guid actor,Guid session,int guests,CancellationToken ct)
    {
        if(session==Guid.Empty || guests is < 1 or > 99) return new(400,Error:"Guests must be between 1 and 99.");
        try{
            await using var c=new NpgsqlConnection(configuration.GetConnectionString("DefaultConnection")??throw new InvalidOperationException("Missing database connection"));
            await c.OpenAsync(ct);
            await using var tx=await c.BeginTransactionAsync(System.Data.IsolationLevel.ReadCommitted,ct);
            await LiveDiningRepository.Authorize(c,tx,tenant,outlet,actor,Permissions.OrdersCreate,ct);
            await LiveDiningRepository.LockOutlet(c,tx,tenant,outlet,actor,ct);
            await using(var cmd=Scoped(c,tx,tenant,outlet,"""
                SELECT coalesce(sum(d.seats),0) FROM public.dining_session_table_assignments x JOIN public.dining_tables d ON d.id=x.table_id
                WHERE x.session_id=@session AND x.tenant_id=@tenant AND x.outlet_id=@outlet AND x.released_at IS NULL
                """)){
                cmd.Parameters.AddWithValue("session",session);
                if(Convert.ToInt64(await cmd.ExecuteScalarAsync(ct))<guests) return new(400,Error:"That is more guests than the table seats.");
            }
            await using(var update=Scoped(c,tx,tenant,outlet,"UPDATE public.dining_sessions SET guest_count=@guests WHERE id=@session AND tenant_id=@tenant AND outlet_id=@outlet AND closed_at IS NULL")){
                update.Parameters.AddWithValue("session",session);update.Parameters.AddWithValue("guests",guests);
                if(await update.ExecuteNonQueryAsync(ct)!=1) return new(409,Error:"This table is closed.");
            }
            var ticket=await ReadTicket(c,tx,tenant,outlet,session,ct);
            await tx.CommitAsync(ct);
            return ticket is null?new(404,Error:"Table not found."):new(200,ticket);
        }catch(PostgresException e) when(e.SqlState==PostgresErrorCodes.UndefinedTable){return new(503,Error:"Order schema unavailable.");}
    }

    /// <summary>Names, changes or clears the waiter on a running table that does not yet have a printed bill.</summary>
    public async Task<TicketResult> SetWaiterAsync(Guid tenant,Guid outlet,Guid actor,Guid session,Guid? waiterMemberId,CancellationToken ct)
    {
        if(session==Guid.Empty) return new(400,Error:"A table or takeaway visit is required.");
        try{
            await using var c=new NpgsqlConnection(configuration.GetConnectionString("DefaultConnection")??throw new InvalidOperationException("Missing database connection"));
            await c.OpenAsync(ct);
            await using var tx=await c.BeginTransactionAsync(System.Data.IsolationLevel.ReadCommitted,ct);
            await LiveDiningRepository.Authorize(c,tx,tenant,outlet,actor,Permissions.OrdersCreate,ct);
            await LiveDiningRepository.LockOutlet(c,tx,tenant,outlet,actor,ct);
            if(waiterMemberId is { } waiter && !await WaiterAssignmentSql.AllowedAsync(c,tx,tenant,outlet,waiter,ct))
                return new(400,Error:"Choose a waiter or captain who works at this outlet.");
            if(await BillIssued(c,tx,tenant,outlet,session,ct)) return new(409,Error:"The bill is already printed, so the waiter cannot be changed.");
            await using(var update=Scoped(c,tx,tenant,outlet,"UPDATE public.dining_sessions SET waiter_member_id=@waiter WHERE id=@session AND tenant_id=@tenant AND outlet_id=@outlet AND closed_at IS NULL")){
                update.Parameters.AddWithValue("session",session);
                update.Parameters.AddWithValue("waiter",NpgsqlDbType.Uuid,(object?)waiterMemberId??DBNull.Value);
                if(await update.ExecuteNonQueryAsync(ct)!=1) return new(409,Error:"This table is closed.");
            }
            var ticket=await ReadTicket(c,tx,tenant,outlet,session,ct);
            await tx.CommitAsync(ct);
            return ticket is null?new(404,Error:"Table not found."):new(200,ticket);
        }catch(PostgresException e) when(e.SqlState is PostgresErrorCodes.UndefinedTable or PostgresErrorCodes.UndefinedColumn){return new(503,Error:"Waiter assignment needs a database update.");}
    }

    public async Task<IReadOnlyList<FloorWaiter>> ListWaitersAsync(Guid tenant,Guid outlet,Guid actor,CancellationToken ct)
    {
        await using var c=new NpgsqlConnection(configuration.GetConnectionString("DefaultConnection")??throw new InvalidOperationException("Missing database connection"));
        await c.OpenAsync(ct);
        await using var tx=await c.BeginTransactionAsync(ct);
        await LiveDiningRepository.Authorize(c,tx,tenant,outlet,actor,Permissions.OrdersRead,ct);
        var rows=await WaiterAssignmentSql.ListAsync(c,tx,tenant,outlet,ct);
        await tx.CommitAsync(ct);
        return rows;
    }

    public async Task<IReadOnlyList<PastOpenItem>> ListOpenItemsAsync(Guid tenant,Guid outlet,Guid actor,CancellationToken ct)
    {
        await using var c=new NpgsqlConnection(configuration.GetConnectionString("DefaultConnection")??throw new InvalidOperationException("Missing database connection"));
        await c.OpenAsync(ct);
        await using var tx=await c.BeginTransactionAsync(ct);
        await LiveDiningRepository.Authorize(c,tx,tenant,outlet,actor,Permissions.OrdersOpenItem,ct);
        var rows=new List<PastOpenItem>();
        // to_jsonb reads the column by name, so a database without the open items update answers with an empty list.
        await using(var cmd=new NpgsqlCommand("""
            SELECT name,unit_price FROM (
                SELECT DISTINCT ON (lower(btrim(i.item_name))) btrim(i.item_name) AS name,i.unit_price,r.created_at
                FROM public.restaurant_order_items i
                JOIN public.restaurant_orders r ON r.id=i.order_id AND r.tenant_id=i.tenant_id AND r.outlet_id=i.outlet_id
                WHERE i.tenant_id=@tenant AND i.outlet_id=@outlet AND i.voided_at IS NULL AND r.status<>'cancelled'
                  AND coalesce((to_jsonb(i)->>'is_open_item')::boolean,false)
                ORDER BY lower(btrim(i.item_name)),r.created_at DESC
            ) latest ORDER BY created_at DESC LIMIT 100
            """,c,tx)){
            cmd.Parameters.AddWithValue("tenant",tenant);cmd.Parameters.AddWithValue("outlet",outlet);
            await using var rd=await cmd.ExecuteReaderAsync(ct);
            while(await rd.ReadAsync(ct)) rows.Add(new(rd.GetString(0),rd.GetDecimal(1)));
        }
        await tx.CommitAsync(ct);
        return rows;
    }

    public async Task<TicketResult> TicketAsync(Guid tenant,Guid outlet,Guid actor,Guid session,CancellationToken ct)
    {
        if(session==Guid.Empty) return new(400,Error:"A table or takeaway visit is required.");
        for(var attempt=0;;attempt++){
            try{
                await using var c=new NpgsqlConnection(configuration.GetConnectionString("DefaultConnection")??throw new InvalidOperationException("Missing database connection"));
                await c.OpenAsync(ct);
                await using var tx=await c.BeginTransactionAsync(System.Data.IsolationLevel.RepeatableRead,ct);
                await LiveDiningRepository.Authorize(c,tx,tenant,outlet,actor,Permissions.OrdersRead,ct);
                var ticket=await ReadTicket(c,tx,tenant,outlet,session,ct);
                await tx.CommitAsync(ct);
                return ticket is null?new(404,Error:"Table not found."):new(200,ticket);
            }catch(PostgresException e) when(e.SqlState==PostgresErrorCodes.UndefinedTable){return new(503,Error:"Order schema unavailable.");}
             catch(PostgresException e) when(e.SqlState is PostgresErrorCodes.DeadlockDetected or PostgresErrorCodes.SerializationFailure){
                if(attempt<4){ await Task.Delay(15*(attempt+1),ct); continue; }
                return new(409,Error:"Concurrent order conflict.");
             }
        }
    }

    private const string EventSql="INSERT INTO public.restaurant_order_events(order_id,tenant_id,outlet_id,version,event_type,actor_id,reason) VALUES(@order,@tenant,@outlet,@version,@event,@actor,@reason)";

    private static async Task AddEvent(Func<string,NpgsqlCommand> sql,long version,string type,string? reason,CancellationToken ct)
    {
        await using var evt=sql(EventSql);
        evt.Parameters.AddWithValue("version",version);evt.Parameters.AddWithValue("event",type);
        evt.Parameters.AddWithValue("reason",NpgsqlDbType.Text,(object?)reason??DBNull.Value);
        await evt.ExecuteNonQueryAsync(ct);
    }

    private static readonly string BillIssuedSql = BillIssuedFor("@session");

    private static string BillIssuedFor(string session) => $"""
        WITH rounds AS (SELECT id,status FROM public.restaurant_orders WHERE tenant_id=@tenant AND outlet_id=@outlet AND session_id={session})
        SELECT EXISTS(SELECT 1 FROM rounds WHERE status='completed')
            OR EXISTS(SELECT 1 FROM public.restaurant_bills b WHERE b.tenant_id=@tenant AND b.outlet_id=@outlet AND b.session_id={session} AND b.superseded_at IS NULL)
            OR EXISTS(SELECT 1 FROM public.restaurant_bills b JOIN rounds r ON r.id=b.order_id WHERE b.tenant_id=@tenant AND b.outlet_id=@outlet AND b.superseded_at IS NULL)
            OR EXISTS(SELECT 1 FROM public.restaurant_bill_orders b JOIN public.restaurant_bills h ON h.id=b.bill_id JOIN rounds r ON r.id=b.order_id WHERE b.tenant_id=@tenant AND b.outlet_id=@outlet AND h.superseded_at IS NULL)
        """;

    private static async Task<bool> BillIssued(NpgsqlConnection c,NpgsqlTransaction tx,Guid tenant,Guid outlet,Guid session,CancellationToken ct)
    {
        await using var cmd=Scoped(c,tx,tenant,outlet,BillIssuedSql);
        cmd.Parameters.AddWithValue("session",session);
        return (bool)(await cmd.ExecuteScalarAsync(ct))!;
    }

    private static async Task<string> StoredFingerprint(NpgsqlConnection c,NpgsqlTransaction tx,Guid tenant,Guid outlet,Guid order,CancellationToken ct)
    {
        await using var cmd=Scoped(c,tx,tenant,outlet,"""
            SELECT i.id,i.menu_item_id,i.variant_id,i.quantity+CASE WHEN i.voided_at IS NULL THEN coalesce((SELECT sum(x.quantity) FROM public.restaurant_order_item_cancellations x WHERE x.order_item_id=i.id AND x.outcome='no_charge'),0)::int ELSE 0 END,i.notes,
                   coalesce(array_agg(m.modifier_option_id) FILTER (WHERE m.modifier_option_id IS DISTINCT FROM i.menu_item_id AND m.modifier_option_id IS NOT NULL),'{}'),
                   i.item_name, NULLIF(to_jsonb(i)->>'station_id','')::uuid
            FROM public.restaurant_order_items i
            LEFT JOIN public.restaurant_order_item_modifiers m ON m.order_item_id=i.id AND m.tenant_id=i.tenant_id AND m.outlet_id=i.outlet_id
            WHERE i.order_id=@order AND i.tenant_id=@tenant AND i.outlet_id=@outlet
            GROUP BY i.id,i.menu_item_id,i.variant_id,i.quantity,i.voided_at,i.notes,i.item_name
            """);
        cmd.Parameters.AddWithValue("order",order);
        var lines=new List<SendRoundLine>();
        await using var rd=await cmd.ExecuteReaderAsync(ct);
        while(await rd.ReadAsync(ct))
            lines.Add(new(rd.GetGuid(0),rd.IsDBNull(1)?Guid.Empty:rd.GetGuid(1),rd.IsDBNull(2)?null:rd.GetGuid(2),rd.GetFieldValue<Guid[]>(5),rd.GetInt32(3),rd.IsDBNull(4)?null:rd.GetString(4),
                UnitPrice:null,OpenItemName:rd.IsDBNull(1)?rd.GetString(6):null,StationId:rd.IsDBNull(1) && !rd.IsDBNull(7)?rd.GetGuid(7):null));
        return SendRoundRules.Fingerprint(lines);
    }

    /// <summary>True when a repeated send carries another price for an open price dish than the one saved the first time.</summary>
    private static async Task<bool> OpenPriceDiffers(NpgsqlConnection c,NpgsqlTransaction tx,Guid tenant,Guid outlet,Guid order,IReadOnlyList<SendRoundLine> lines,CancellationToken ct)
    {
        var typed=lines.Where(l=>l.UnitPrice.HasValue).ToArray();
        if(typed.Length==0) return false;
        await using var cmd=Scoped(c,tx,tenant,outlet,$"""
            SELECT EXISTS(
                SELECT 1 FROM unnest(@ids,@prices) AS sent(id,price)
                JOIN public.restaurant_order_items i ON i.id=sent.id AND i.order_id=@order AND i.tenant_id=@tenant AND i.outlet_id=@outlet
                LEFT JOIN public.menu_items m ON m.id=i.menu_item_id AND m.tenant_id=i.tenant_id
                WHERE i.unit_price<>sent.price AND (coalesce((to_jsonb(i)->>'is_open_item')::boolean,false) OR (m.id IS NOT NULL AND {IsOpenPriceSql})))
            """);
        cmd.Parameters.AddWithValue("order",order);
        cmd.Parameters.AddWithValue("ids",typed.Select(l=>l.LineId).ToArray());
        cmd.Parameters.AddWithValue("prices",typed.Select(l=>l.UnitPrice!.Value).ToArray());
        return (bool)(await cmd.ExecuteScalarAsync(ct))!;
    }

    /// <summary>
    /// Reads the ticket for a session in this outlet, or null when the session is not here. Every query goes out in one batch
    /// (one round trip to the database) instead of a few queries plus two more for each round.
    /// </summary>
    private static async Task<DiningTicket?> ReadTicket(NpgsqlConnection c,NpgsqlTransaction tx,Guid tenant,Guid outlet,Guid session,CancellationToken ct)
    {
        await using var batch=new NpgsqlBatch(c,tx);
        void Add(string sql){
            var cmd=new NpgsqlBatchCommand(sql);
            cmd.Parameters.AddWithValue("tenant",tenant);cmd.Parameters.AddWithValue("outlet",outlet);cmd.Parameters.AddWithValue("session",session);
            batch.BatchCommands.Add(cmd);
        }
        Add("SELECT s.closed_at IS NULL, to_jsonb(s)->>'billing_mode' FROM public.dining_sessions s WHERE s.id=@session AND s.tenant_id=@tenant AND s.outlet_id=@outlet");
        Add("SELECT id,status,created_by,version FROM public.restaurant_orders WHERE tenant_id=@tenant AND outlet_id=@outlet AND session_id=@session ORDER BY created_at,id");
        Add("""
            SELECT t.order_id,t.id,t.station_id,t.station_name,t.status,t.version,t.created_at
            FROM public.restaurant_kot_tickets t JOIN public.restaurant_orders o ON o.id=t.order_id AND o.tenant_id=t.tenant_id AND o.outlet_id=t.outlet_id
            WHERE o.session_id=@session AND t.tenant_id=@tenant AND t.outlet_id=@outlet ORDER BY t.station_name,t.id
            """);
        Add("""
            SELECT l.order_item_id,t.status FROM public.restaurant_kot_lines l
            JOIN public.restaurant_kot_tickets t ON t.id=l.ticket_id AND t.order_id=l.order_id AND t.tenant_id=l.tenant_id AND t.outlet_id=l.outlet_id
            JOIN public.restaurant_orders o ON o.id=l.order_id AND o.tenant_id=l.tenant_id AND o.outlet_id=l.outlet_id
            WHERE o.session_id=@session AND l.tenant_id=@tenant AND l.outlet_id=@outlet
            """);
        Add("""
            SELECT x.order_id,x.order_item_id,i.item_name,x.quantity,x.reason_code,x.note,x.outcome,x.kitchen_status,x.created_at,x.requested_by
            FROM public.restaurant_order_item_cancellations x
            JOIN public.restaurant_order_items i ON i.id=x.order_item_id AND i.tenant_id=x.tenant_id AND i.outlet_id=x.outlet_id
            JOIN public.restaurant_orders o ON o.id=x.order_id AND o.tenant_id=x.tenant_id AND o.outlet_id=x.outlet_id
            WHERE o.session_id=@session AND x.tenant_id=@tenant AND x.outlet_id=@outlet ORDER BY x.created_at,x.id
            """);
        Add("""
            SELECT t.order_id,j.ticket_id,count(*)::int,(array_agg(j.status ORDER BY j.created_at DESC,j.id))[1],max(j.created_at)
            FROM public.restaurant_kot_print_jobs j
            JOIN public.restaurant_kot_tickets t ON t.id=j.ticket_id AND t.tenant_id=j.tenant_id AND t.outlet_id=j.outlet_id
            JOIN public.restaurant_orders o ON o.id=t.order_id AND o.tenant_id=t.tenant_id AND o.outlet_id=t.outlet_id
            WHERE o.session_id=@session AND j.tenant_id=@tenant AND j.outlet_id=@outlet AND j.kind='kot'
            GROUP BY t.order_id,j.ticket_id
            """);
        // The same rows Details() reads for each round, for all rounds of the session at once.
        Add("""
            SELECT i.order_id,i.id,i.menu_item_id,i.variant_id,i.item_name,i.variant_name,i.tax_category,i.unit_price,i.quantity,i.notes
            FROM public.restaurant_order_items i JOIN public.restaurant_orders o ON o.id=i.order_id AND o.tenant_id=i.tenant_id AND o.outlet_id=i.outlet_id
            WHERE o.session_id=@session AND i.tenant_id=@tenant AND i.outlet_id=@outlet AND i.voided_at IS NULL ORDER BY i.id
            """);
        Add("""
            SELECT m.order_item_id,m.id,m.group_name,m.option_name,m.unit_price,m.modifier_option_id
            FROM public.restaurant_order_item_modifiers m
            JOIN public.restaurant_order_items i ON i.id=m.order_item_id AND i.tenant_id=m.tenant_id AND i.outlet_id=m.outlet_id
            JOIN public.restaurant_orders o ON o.id=i.order_id AND o.tenant_id=i.tenant_id AND o.outlet_id=i.outlet_id
            WHERE o.session_id=@session AND i.tenant_id=@tenant AND i.outlet_id=@outlet AND i.voided_at IS NULL ORDER BY m.id
            """);
        Add(BillIssuedSql);
        Add("""
            SELECT NULLIF(to_jsonb(s)->>'waiter_member_id','')::uuid,
                   CASE WHEN NULLIF(to_jsonb(s)->>'waiter_member_id','') IS NULL THEN NULL
                        ELSE (SELECT COALESCE(NULLIF(btrim(pr.full_name),''), NULLIF(btrim(pr.email),''), initcap(replace(m.role,'_',' ')))
                              FROM public.tenant_members m LEFT JOIN public.profiles pr ON pr.id=m.user_id
                              WHERE m.id=NULLIF(to_jsonb(s)->>'waiter_member_id','')::uuid AND m.tenant_id=@tenant) END,
                   (SELECT seat.area_id FROM public.dining_session_table_assignments sits JOIN public.dining_tables seat ON seat.id=sits.table_id
                    WHERE sits.session_id=s.id AND sits.released_at IS NULL ORDER BY sits.assigned_at,sits.id LIMIT 1),
                   (SELECT sum(b.total_minor)::bigint FROM public.restaurant_bills b
                    WHERE b.session_id=s.id AND b.tenant_id=@tenant AND b.outlet_id=@outlet AND b.superseded_at IS NULL)
            FROM public.dining_sessions s WHERE s.id=@session AND s.tenant_id=@tenant AND s.outlet_id=@outlet
            """);

        await using var rd=await batch.ExecuteReaderAsync(ct);
        if(!await rd.ReadAsync(ct) || rd.IsDBNull(0)) return null;
        var open=rd.GetBoolean(0);
        var billingMode=rd.IsDBNull(1)?null:rd.GetString(1);

        await rd.NextResultAsync(ct);
        var rounds=new List<(Guid Id,string Status,Guid SentBy,long Version)>();
        var drafts=0;
        while(await rd.ReadAsync(ct)){
            var status=rd.GetString(1);
            if(status=="draft")drafts++;
            rounds.Add((rd.GetGuid(0),status,rd.GetGuid(2),rd.GetInt64(3)));
        }

        await rd.NextResultAsync(ct);
        var tickets=new Dictionary<Guid,List<(KotTicket Ticket,DateTimeOffset CreatedAt)>>();
        while(await rd.ReadAsync(ct)){
            var orderId=rd.GetGuid(0);
            if(!tickets.TryGetValue(orderId,out var list)) tickets[orderId]=list=[];
            list.Add((new(rd.GetGuid(1),rd.GetGuid(2),rd.GetString(3),rd.GetString(4),rd.GetInt64(5)),rd.GetFieldValue<DateTimeOffset>(6)));
        }

        await rd.NextResultAsync(ct);
        var lineStatus=new Dictionary<Guid,string>();
        while(await rd.ReadAsync(ct)) lineStatus[rd.GetGuid(0)]=rd.GetString(1);

        await rd.NextResultAsync(ct);
        var cancelled=new Dictionary<Guid,List<TicketCancellation>>();
        while(await rd.ReadAsync(ct)){
            var orderId=rd.GetGuid(0);
            if(!cancelled.TryGetValue(orderId,out var list)) cancelled[orderId]=list=[];
            list.Add(new(rd.GetGuid(1),rd.GetString(2),rd.GetInt32(3),rd.GetString(4),rd.IsDBNull(5)?null:rd.GetString(5),rd.GetString(6),rd.GetString(7),rd.GetFieldValue<DateTimeOffset>(8),rd.GetGuid(9)));
        }

        await rd.NextResultAsync(ct);
        var prints=new Dictionary<Guid,List<TicketPrint>>();
        while(await rd.ReadAsync(ct)){
            var orderId=rd.GetGuid(0);
            if(!prints.TryGetValue(orderId,out var list)) prints[orderId]=list=[];
            list.Add(new(rd.GetGuid(1),rd.GetInt32(2),rd.GetString(3),rd.GetFieldValue<DateTimeOffset>(4)));
        }

        await rd.NextResultAsync(ct);
        var itemsByRound=new Dictionary<Guid,List<OrderLine>>();
        var modifiers=new Dictionary<Guid,List<OrderModifier>>();
        while(await rd.ReadAsync(ct)){
            var orderId=rd.GetGuid(0);var id=rd.GetGuid(1);var list=new List<OrderModifier>();modifiers.Add(id,list);
            if(!itemsByRound.TryGetValue(orderId,out var lines)) itemsByRound[orderId]=lines=[];
            lines.Add(new(id,rd.IsDBNull(2)?Guid.Empty:rd.GetGuid(2),rd.IsDBNull(3)?null:rd.GetGuid(3),rd.GetString(4),rd.IsDBNull(5)?null:rd.GetString(5),rd.GetString(6),rd.GetDecimal(7),rd.GetInt32(8),rd.IsDBNull(9)?null:rd.GetString(9),list));
        }

        await rd.NextResultAsync(ct);
        while(await rd.ReadAsync(ct)) modifiers[rd.GetGuid(0)].Add(new(rd.GetGuid(1),rd.GetString(2),rd.GetString(3),rd.GetDecimal(4),rd.GetGuid(5)));

        await rd.NextResultAsync(ct);
        await rd.ReadAsync(ct);
        var billIssued=rd.GetBoolean(0);

        Guid? waiterMemberId=null; string? waiterName=null; Guid? areaId=null; long? billTotal=null;
        await rd.NextResultAsync(ct);
        if(await rd.ReadAsync(ct)){
            waiterMemberId=rd.IsDBNull(0)?null:rd.GetGuid(0);
            waiterName=rd.IsDBNull(1)?null:rd.GetString(1);
            areaId=rd.IsDBNull(2)?null:rd.GetGuid(2);
            billTotal=rd.IsDBNull(3)?null:rd.GetInt64(3);
        }

        var result=new List<TicketRound>();
        decimal subtotal=0;
        long version=rounds.Count;
        var sentIndex=0;
        foreach(var round in rounds){
            var details=new OrderDetails(new OrderHeader(round.Id,session,round.Status,"INR",round.Version),
                itemsByRound.TryGetValue(round.Id,out var roundItems)?roundItems.ToArray():[]);
            var kitchen=tickets.TryGetValue(round.Id,out var list)?list:[];
            var lines=details.Items.Select(i=>new TicketLine(i.Id,i.MenuItemId,i.VariantId,i.ItemName,i.VariantName,i.Quantity,i.Notes,
                i.Modifiers.Select(m=>m.OptionName).ToArray(),i.Modifiers.Where(m=>m.ModifierOptionId.HasValue && m.ModifierOptionId!=i.MenuItemId).Select(m=>m.ModifierOptionId!.Value).ToArray(),i.LineTotal,SendRoundRules.KitchenStatus(lineStatus.GetValueOrDefault(i.Id)))).ToArray();
            var number=round.Status=="draft"?0:++sentIndex;
            DateTimeOffset? sentAt=kitchen.Count>0?kitchen.Min(k=>k.CreatedAt):null;
            result.Add(new(round.Id,number,round.Status,round.SentBy,sentAt,lines,kitchen.Select(k=>k.Ticket).ToArray(),cancelled.TryGetValue(round.Id,out var gone)?gone:[],prints.TryGetValue(round.Id,out var printed)?printed:[]));
            if(round.Status is "confirmed" or "completed") subtotal+=details.Subtotal;
            version+=round.Version+kitchen.Sum(k=>k.Ticket.Version+1)+(cancelled.TryGetValue(round.Id,out var cancels)?cancels.Count:0)+(prints.TryGetValue(round.Id,out var jobs)?jobs.Sum(p=>p.Jobs):0);
        }
        return new(session,open,billIssued,version,subtotal,drafts,result,waiterMemberId,waiterName,areaId,billTotal,billingMode);
    }
}
