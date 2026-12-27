using HospitalityOS.Application.Billing;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

[Collection(TenantBillSettings.Collection)]
public sealed class KotDispatchIntegrationTests
{
    [OrderDisposableFact]
    public async Task DispatchRoutingSnapshotsAndConcurrentRetries()
    {
        Assert.Equal("true",Environment.GetEnvironmentVariable("GITHUB_ACTIONS"));
        const string connection="Host=127.0.0.1;Port=54322;Database=postgres;Username=postgres;Password=postgres;SSL Mode=Disable";
        Assert.Equal(connection,Environment.GetEnvironmentVariable("HOS_ORDER_TEST_CONNECTION"));
        var tenant=Guid.Parse(Environment.GetEnvironmentVariable("HOS_ORDER_TEST_TENANT")!);
        var actor=Guid.Parse(Environment.GetEnvironmentVariable("HOS_ORDER_TEST_OWNER")!);
        var config=new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?>{["ConnectionStrings:DefaultConnection"]=AppLogin.For(connection)}).Build();
        var dining=new LiveDiningRepository(config);
        var orders=new OrderRepository(config);
        var kot=new KotRepository(config);
        using var timeout=new CancellationTokenSource(TimeSpan.FromSeconds(180));
        var ct=timeout.Token;
        await using var db=new NpgsqlConnection(connection);
        await db.OpenAsync(ct);
        async Task<object?> Sql(string sql,params (string,object)[] args){
            await using var cmd=new NpgsqlCommand(sql,db);
            foreach(var (name,value) in args)cmd.Parameters.AddWithValue(name,value);
            return await cmd.ExecuteScalarAsync(ct);
        }
        Assert.Equal("YES",await Sql("SELECT current_setting('hospitalityos.disposable',true)"));
        var foreignTenant=Guid.NewGuid();var foreignActor=Guid.NewGuid();var foreignOutlet=Guid.NewGuid();var other=Guid.NewGuid();var outlet=Guid.NewGuid();var category=Guid.NewGuid();var stationA=Guid.NewGuid();var stationB=Guid.NewGuid();
        var menuA=Guid.NewGuid();var menuB=Guid.NewGuid();var order=Guid.NewGuid();var dispatch=Guid.NewGuid();
        var cashier=Guid.NewGuid();
        var customerPhone="+919"+Random.Shared.NextInt64(100000000,999999999).ToString();
        var foreignPhone="+918"+Random.Shared.NextInt64(100000000,999999999).ToString();
        try{
            await Sql("INSERT INTO auth.users(id,email) VALUES(@a,@email)",("a",foreignActor),("email",foreignActor+"@example.invalid"));
            await Sql("INSERT INTO public.tenants(id,name,slug) VALUES(@t,'Billing isolation',@slug)",("t",foreignTenant),("slug",foreignTenant.ToString()));
            await Sql("INSERT INTO public.tenant_members(tenant_id,user_id,role) VALUES(@t,@a,'owner')",("t",foreignTenant),("a",foreignActor));
            await Sql("INSERT INTO public.outlets(id,tenant_id,name) VALUES(@o,@t,'Foreign billing fixture')",("o",foreignOutlet),("t",foreignTenant));
            await Sql("INSERT INTO public.outlets(id,tenant_id,name) VALUES(@o,@t,'KOT fixture')",("o",outlet),("t",tenant));
            await Sql("INSERT INTO public.outlets(id,tenant_id,name) VALUES(@o,@t,'KOT isolation fixture')",("o",other),("t",tenant));
            var area=(Guid)(await Sql("INSERT INTO public.dining_areas(outlet_id,name) VALUES(@o,'Kitchen test') RETURNING id",("o",outlet)))!;
            var table=(Guid)(await Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(@o,@a,'KOT',4) RETURNING id",("o",outlet),("a",area)))!;
            Assert.Equal(204,(await dining.ChangeAsync(tenant,outlet,actor,table,LiveTableAction.Open,0,2,ct)).StatusCode);
            var session=(await dining.ReadAsync(tenant,outlet,actor,ct)).Single(x=>x.TableId==table).SessionId!.Value;
            // Customer identity is tenant-wide; session attachment is outlet-scoped.
            var customerId=(Guid)(await Sql("INSERT INTO public.restaurant_customers(tenant_id,phone,display_name) VALUES(@t,@p,'Local fixture customer') RETURNING id",("t",tenant),("p",customerPhone)))!;
            var foreignCustomerId=(Guid)(await Sql("INSERT INTO public.restaurant_customers(tenant_id,phone,display_name) VALUES(@t,@p,'Foreign fixture customer') RETURNING id",("t",foreignTenant),("p",customerPhone)))!;
            await Sql("INSERT INTO public.restaurant_customers(tenant_id,phone,display_name) VALUES(@t,@p,'Foreign only')",("t",foreignTenant),("p",foreignPhone));
            Assert.Equal("Local fixture customer",(await dining.FindCustomerAsync(tenant,outlet,actor,customerPhone,ct))?.Name);
            Assert.Equal("Local fixture customer",(await dining.FindCustomerAsync(tenant,other,actor,customerPhone,ct))?.Name);
            Assert.Equal("Foreign fixture customer",(await dining.FindCustomerAsync(foreignTenant,foreignOutlet,foreignActor,customerPhone,ct))?.Name);
            Assert.Null(await dining.FindCustomerAsync(tenant,outlet,actor,foreignPhone,ct));
            await Assert.ThrowsAsync<LiveDiningAccessException>(()=>dining.FindCustomerAsync(tenant,outlet,foreignActor,customerPhone,ct));
            var input=new DiningCustomerInput(customerPhone,"Do not overwrite");
            Assert.Equal(404,(await dining.AttachCustomerAsync(tenant,other,actor,session,input,ct)).StatusCode);
            Assert.Equal(404,(await dining.AttachCustomerAsync(foreignTenant,foreignOutlet,foreignActor,session,input,ct)).StatusCode);
            await Assert.ThrowsAsync<LiveDiningAccessException>(()=>dining.AttachCustomerAsync(tenant,outlet,foreignActor,session,input,ct));
            var fkFailure=await Assert.ThrowsAsync<PostgresException>(()=>Sql("INSERT INTO public.dining_session_customers(session_id,outlet_id,tenant_id,customer_id,linked_by) VALUES(@s,@o,@t,@c,@a)",("s",session),("o",outlet),("t",tenant),("c",foreignCustomerId),("a",actor)));
            Assert.Equal(PostgresErrorCodes.ForeignKeyViolation,fkFailure.SqlState);
            var outletFailure=await Assert.ThrowsAsync<PostgresException>(()=>Sql("INSERT INTO public.dining_session_customers(session_id,outlet_id,tenant_id,customer_id,linked_by) VALUES(@s,@o,@t,@c,@a)",("s",session),("o",other),("t",tenant),("c",customerId),("a",actor)));
            Assert.Equal(PostgresErrorCodes.ForeignKeyViolation,outletFailure.SqlState);
            Assert.Equal(204,(await dining.AttachCustomerAsync(tenant,outlet,actor,session,input,ct)).StatusCode);
            Assert.Equal(customerId,await Sql("SELECT customer_id FROM public.dining_session_customers WHERE session_id=@s",("s",session)));
            Assert.Equal("Local fixture customer",(await dining.FindCustomerAsync(tenant,outlet,actor,customerPhone,ct))?.Name);
            await Sql("INSERT INTO public.menu_categories(id,tenant_id,name,slug) VALUES(@c,@t,'KOT test',@slug)",("c",category),("t",tenant),("slug",category.ToString()));
            foreach(var (station,menu,name) in new[]{(stationA,menuA,"Hot"),(stationB,menuB,"Cold")}){
                await Sql("INSERT INTO public.kitchen_stations(id,tenant_id,outlet_id,name) VALUES(@s,@t,@o,@n)",("s",station),("t",tenant),("o",outlet),("n",name));
                await Sql("INSERT INTO public.menu_items(id,tenant_id,category_id,station_id,name,base_price) VALUES(@m,@t,@c,@s,@n,100)",("m",menu),("t",tenant),("c",category),("s",station),("n",name));
            }
            Assert.Equal(201,(await orders.CreateAsync(tenant,outlet,actor,session,order,ct)).StatusCode);
            Task<KotDispatchResult> Send(Guid id,long version)=>kot.DispatchAsync(tenant,outlet,actor,order,id,version,ct);
            Assert.Empty(Assert.IsType<KotTicket[]>((await kot.OrderTicketsAsync(tenant,outlet,actor,order,ct)).Data));
            Assert.Equal(409,(await Send(dispatch,0)).StatusCode);
            Assert.Equal(200,(await orders.ChangeItemAsync(tenant,outlet,actor,order,Guid.NewGuid(),menuA,0,2,"Less spicy",OrderItemAction.Add,ct)).StatusCode);
            Assert.Equal(200,(await orders.ChangeItemAsync(tenant,outlet,actor,order,Guid.NewGuid(),menuB,1,1,"No ice",OrderItemAction.Add,ct)).StatusCode);
            Assert.Equal(200,(await orders.ConfirmAsync(tenant,outlet,actor,order,2,ct)).StatusCode);
            async Task<long> Count(string tableName)=>(long)(await Sql("SELECT count(*) FROM public."+tableName+" WHERE order_id=@id",("id",order)))!;
            async Task Empty(){foreach(var t in new[]{"restaurant_kot_tickets","restaurant_kot_lines","restaurant_kot_events"})Assert.Equal(0L,await Count(t));}
            Assert.Equal(409,(await Send(dispatch,2)).StatusCode);
            await Sql("UPDATE public.kitchen_stations SET is_active=false WHERE id=@id",("id",stationB));
            Assert.Equal(409,(await Send(dispatch,3)).StatusCode);
            await Empty();
            await Sql("UPDATE public.kitchen_stations SET is_active=true WHERE id=@id",("id",stationB));
            await Sql("UPDATE public.menu_items SET name='Renamed after confirmation' WHERE id=@id",("id",menuA));
            // A station at another outlet is forbidden, a shared station in this tenant is valid.
            await Sql("UPDATE public.kitchen_stations SET outlet_id=@other WHERE id=@id",("other",other),("id",stationB));
            Assert.Equal(409,(await Send(dispatch,3)).StatusCode);
            await Empty();
            await Sql("UPDATE public.kitchen_stations SET outlet_id=NULL WHERE id=@id",("id",stationB));
            // A suppressed audit insert must roll back tickets AND lines, not report success.
            await Sql("CREATE FUNCTION public.wtr_dispatch_skip_event() RETURNS trigger LANGUAGE plpgsql AS $wtr_dispatch$ BEGIN IF NEW.order_id::text=TG_ARGV[0] THEN RETURN NULL; END IF; RETURN NEW; END; $wtr_dispatch$");
            try{
                await Sql("CREATE TRIGGER wtr_dispatch_skip_event BEFORE INSERT ON public.restaurant_kot_events FOR EACH ROW EXECUTE FUNCTION public.wtr_dispatch_skip_event('"+order.ToString("D")+"')");
                Assert.Equal(409,(await Send(dispatch,3)).StatusCode);
                await Empty();
            }finally{
                await Sql("DROP TRIGGER IF EXISTS wtr_dispatch_skip_event ON public.restaurant_kot_events");
                await Sql("DROP FUNCTION IF EXISTS public.wtr_dispatch_skip_event()");
            }
            var beforeDispatch=Assert.IsType<OrderDetails>((await orders.DetailsAsync(tenant,outlet,actor,order,ct)).Data);
            var results=await Task.WhenAll(Send(dispatch,3),Send(dispatch,3));
            var afterDispatch=Assert.IsType<OrderDetails>((await orders.DetailsAsync(tenant,outlet,actor,order,ct)).Data);
            Assert.Equal(beforeDispatch.Order,afterDispatch.Order);
            Assert.Equal(beforeDispatch.Subtotal,afterDispatch.Subtotal);
            Assert.Equal(System.Text.Json.JsonSerializer.Serialize(beforeDispatch),System.Text.Json.JsonSerializer.Serialize(afterDispatch));
            Assert.Equal(new[]{200,201},results.Select(x=>x.StatusCode).OrderBy(x=>x).ToArray());
            Assert.Equal(409,(await Send(Guid.NewGuid(),3)).StatusCode);
            Assert.Equal(2L,await Count("restaurant_kot_tickets"));
            Assert.Equal(2L,await Count("restaurant_kot_lines"));
            Assert.Equal(2L,await Count("restaurant_kot_events"));
            Assert.Equal(1L,(long)(await Sql("SELECT count(*) FROM public.restaurant_kot_lines WHERE order_id=@id AND item_name='Hot' AND quantity=2 AND notes='Less spicy'",("id",order)))!);
            Assert.Equal(2L,(long)(await Sql("SELECT count(*) FROM public.restaurant_kot_events WHERE order_id=@id AND version=0 AND event_type='queued' AND actor_id=@a",("id",order),("a",actor)))!);
            Assert.Equal(2,Assert.IsType<KotTicket[]>((await kot.OrderTicketsAsync(tenant,outlet,actor,order,ct)).Data).Length);
            Assert.Equal(404,(await kot.OrderTicketsAsync(tenant,other,actor,order,ct)).StatusCode);
            Assert.Equal(404,(await kot.OrderTicketsAsync(foreignTenant,foreignOutlet,foreignActor,order,ct)).StatusCode);
            Assert.Equal(404,(await kot.OrderTicketsAsync(tenant,outlet,actor,Guid.NewGuid(),ct)).StatusCode);
            await Assert.ThrowsAsync<LiveDiningAccessException>(()=>kot.OrderTicketsAsync(tenant,outlet,Guid.NewGuid(),order,ct));
            // WTR-2.7.4a: transfer a real confirmed order with committed kitchen tickets.
            // Capture repository-visible data as well as immutable IDs and audit cardinality.
            var transferTarget=(Guid)(await Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(@o,@a,'KOT transfer',4) RETURNING id",("o",outlet),("a",area)))!;
            var narrowTarget=(Guid)(await Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(@o,@a,'KOT small',1) RETURNING id",("o",outlet),("a",area)))!;
            var foreignArea=(Guid)(await Sql("INSERT INTO public.dining_areas(outlet_id,name) VALUES(@o,'Other outlet transfer') RETURNING id",("o",other)))!;
            var foreignTarget=(Guid)(await Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(@o,@a,'Foreign target',4) RETURNING id",("o",other),("a",foreignArea)))!;
            var originalTable=table;
            var original=(await dining.ReadAsync(tenant,outlet,actor,ct)).Single(x=>x.TableId==originalTable);
            var originalCustomer=await dining.ReadSessionCustomerAsync(tenant,outlet,actor,session,ct);
            Assert.True(originalCustomer.SessionExists);Assert.Equal(customerPhone,originalCustomer.Customer?.Phone);
            var originalOrder=Assert.IsType<OrderDetails>((await orders.DetailsAsync(tenant,outlet,actor,order,ct)).Data);
            var originalTickets=Assert.IsType<KotTicket[]>((await kot.OrderTicketsAsync(tenant,outlet,actor,order,ct)).Data).OrderBy(x=>x.Id).ToArray();
            async Task<SessionOrderSummary> TransferSummary(){
                var result=await orders.SessionSummariesAsync(tenant,outlet,actor,new[]{session},ct);
                Assert.Equal(200,result.StatusCode);
                return Assert.Single(Assert.IsAssignableFrom<IEnumerable<SessionOrderSummary>>(result.Data));
            }
            var originalSummary=await TransferSummary();
            Assert.Equal(1L,originalSummary.ConfirmedCount);Assert.Equal(300m,originalSummary.ConfirmedSubtotal);
            Assert.Equal(0m,originalSummary.DraftSubtotal);
            async Task<string> TransferSnapshot(){
                // jsonb arrays ordered by stable primary keys compare complete stored rows.
                var result=await Sql("""
                    SELECT jsonb_build_object(
                      'customer', (SELECT to_jsonb(c) FROM public.restaurant_customers c WHERE c.id=@customer),
                      'link', (SELECT to_jsonb(c) FROM public.dining_session_customers c WHERE c.session_id=@session),
                      'orders', (SELECT jsonb_agg(to_jsonb(o) ORDER BY o.id) FROM public.restaurant_orders o WHERE o.session_id=@session),
                      'items', (SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM public.restaurant_order_items i WHERE i.order_id=@order),
                      'orderEvents', (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.version) FROM public.restaurant_order_events e WHERE e.order_id=@order),
                      'tickets', (SELECT jsonb_agg(to_jsonb(k) ORDER BY k.id) FROM public.restaurant_kot_tickets k WHERE k.order_id=@order),
                      'lines', (SELECT jsonb_agg(to_jsonb(k) ORDER BY k.id) FROM public.restaurant_kot_lines k WHERE k.order_id=@order),
                      'kitchenEvents', (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.ticket_id,e.version) FROM public.restaurant_kot_events e WHERE e.order_id=@order)
                    )::text
                    """,("customer",customerId),("session",session),("order",order));
                return Assert.IsType<string>(result);
            }
            var originalSnapshot=await TransferSnapshot();
            Assert.Equal(409,(await dining.TransferAsync(tenant,outlet,actor,originalTable,transferTarget,original.Version+1,0,ct)).StatusCode);
            Assert.Equal(409,(await dining.TransferAsync(tenant,outlet,actor,originalTable,transferTarget,original.Version,1,ct)).StatusCode);
            Assert.Equal(400,(await dining.TransferAsync(tenant,outlet,actor,originalTable,narrowTarget,original.Version,0,ct)).StatusCode);
            Assert.Equal(404,(await dining.TransferAsync(tenant,outlet,actor,originalTable,foreignTarget,original.Version,0,ct)).StatusCode);
            await Assert.ThrowsAsync<LiveDiningAccessException>(()=>dining.TransferAsync(tenant,outlet,foreignActor,originalTable,transferTarget,original.Version,0,ct));
            Assert.Equal(original,(await dining.ReadAsync(tenant,outlet,actor,ct)).Single(x=>x.TableId==originalTable));
            Assert.Equal(originalSnapshot,await TransferSnapshot());
            Assert.Equal(originalSummary,await TransferSummary());
            Assert.Equal(204,(await dining.TransferAsync(tenant,outlet,actor,originalTable,transferTarget,original.Version,0,ct)).StatusCode);
            var transferredFloor=await dining.ReadAsync(tenant,outlet,actor,ct);
            var oldTable=transferredFloor.Single(x=>x.TableId==originalTable);
            Assert.Equal("cleaning",oldTable.Status);Assert.Null(oldTable.SessionId);Assert.Equal(original.Version+1,oldTable.Version);
            var newTable=transferredFloor.Single(x=>x.TableId==transferTarget);
            Assert.Equal("occupied",newTable.Status);Assert.Equal(session,newTable.SessionId);Assert.Equal(original.GuestCount,newTable.GuestCount);Assert.Equal(1L,newTable.Version);
            Assert.Single(transferredFloor.Where(x=>x.SessionId==session));
            Assert.Equal(1L,await Sql("SELECT count(*) FROM public.dining_session_table_assignments WHERE session_id=@s AND released_at IS NULL",("s",session)));
            Assert.Equal(originalCustomer,await dining.ReadSessionCustomerAsync(tenant,outlet,actor,session,ct));
            var afterTransferOrder=Assert.IsType<OrderDetails>((await orders.DetailsAsync(tenant,outlet,actor,order,ct)).Data);
            Assert.Equal(originalOrder.Order,afterTransferOrder.Order);
            Assert.Equal(originalOrder.Subtotal,afterTransferOrder.Subtotal);
            var transferOrders=Assert.IsType<OrderPage>((await orders.ListAsync(tenant,outlet,actor,session,0,50,ct)).Data);
            Assert.Equal(originalOrder.Order,Assert.Single(transferOrders.Orders));
            Assert.Equal(originalTickets,Assert.IsType<KotTicket[]>((await kot.OrderTicketsAsync(tenant,outlet,actor,order,ct)).Data).OrderBy(x=>x.Id).ToArray());
            Assert.Equal(originalSummary,await TransferSummary());
            Assert.Equal(originalSnapshot,await TransferSnapshot());
            // Transfer must not trigger another dispatch or permit a fresh dispatch ID.
            Assert.Equal(200,(await Send(dispatch,3)).StatusCode);
            Assert.Equal(409,(await Send(Guid.NewGuid(),3)).StatusCode);
            Assert.Equal(originalSnapshot,await TransferSnapshot());
            Assert.Equal(409,(await dining.TransferAsync(tenant,outlet,actor,originalTable,transferTarget,original.Version,0,ct)).StatusCode);
            Assert.Equal(409,(await dining.ChangeAsync(tenant,outlet,actor,transferTarget,LiveTableAction.Close,newTable.Version,null,ct)).StatusCode);
            // Continue the existing kitchen, billing, payment and close regression on the moved table.
            table=transferTarget;
            // WTR-2.7.4b: merge an available table into the transferred visit.
            // Independent occupied sessions are never consolidated by this operation.
            var mergeTarget=(Guid)(await Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(@o,@a,'KOT merge',4) RETURNING id",("o",outlet),("a",area)))!;
            var independentTable=(Guid)(await Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(@o,@a,'Independent visit',4) RETURNING id",("o",outlet),("a",area)))!;
            Assert.Equal(204,(await dining.ChangeAsync(tenant,outlet,actor,independentTable,LiveTableAction.Open,0,1,ct)).StatusCode);
            var independent=(await dining.ReadAsync(tenant,outlet,actor,ct)).Single(x=>x.TableId==independentTable);
            Assert.NotNull(independent.SessionId);Assert.NotEqual(session,independent.SessionId);
            var beforeMergeFloor=await dining.ReadAsync(tenant,outlet,actor,ct);
            var mergeSource=beforeMergeFloor.Single(x=>x.TableId==table);
            var mergeDestination=beforeMergeFloor.Single(x=>x.TableId==mergeTarget);
            var beforeMergeSnapshot=await TransferSnapshot();
            var beforeMergeSummary=await TransferSummary();
            Assert.Equal(400,(await dining.MergeAsync(tenant,outlet,actor,table,table,mergeSource.Version,mergeSource.Version,ct)).StatusCode);
            Assert.Equal(409,(await dining.MergeAsync(tenant,outlet,actor,table,mergeTarget,mergeSource.Version+1,mergeDestination.Version,ct)).StatusCode);
            Assert.Equal(409,(await dining.MergeAsync(tenant,outlet,actor,table,mergeTarget,mergeSource.Version,mergeDestination.Version+1,ct)).StatusCode);
            Assert.Equal(409,(await dining.MergeAsync(tenant,outlet,actor,table,independentTable,mergeSource.Version,independent.Version,ct)).StatusCode);
            Assert.Equal(409,(await dining.MergeAsync(tenant,outlet,actor,table,originalTable,mergeSource.Version,oldTable.Version,ct)).StatusCode);
            Assert.Equal(404,(await dining.MergeAsync(tenant,outlet,actor,table,foreignTarget,mergeSource.Version,0,ct)).StatusCode);
            await Assert.ThrowsAsync<LiveDiningAccessException>(()=>dining.MergeAsync(tenant,outlet,foreignActor,table,mergeTarget,mergeSource.Version,mergeDestination.Version,ct));
            var rejectedMergeFloor=await dining.ReadAsync(tenant,outlet,actor,ct);
            Assert.Equal(beforeMergeFloor.OrderBy(x=>x.TableId).ToArray(),rejectedMergeFloor.OrderBy(x=>x.TableId).ToArray());
            Assert.Equal(beforeMergeSnapshot,await TransferSnapshot());
            Assert.Equal(beforeMergeSummary,await TransferSummary());
            Assert.Equal(204,(await dining.MergeAsync(tenant,outlet,actor,table,mergeTarget,mergeSource.Version,mergeDestination.Version,ct)).StatusCode);
            var mergedFloor=await dining.ReadAsync(tenant,outlet,actor,ct);
            var mergedMembers=mergedFloor.Where(x=>x.SessionId==session).OrderBy(x=>x.TableId).ToArray();
            Assert.Equal(new[]{table,mergeTarget}.OrderBy(x=>x).ToArray(),mergedMembers.Select(x=>x.TableId).ToArray());
            Assert.All(mergedMembers,x=>{Assert.Equal("occupied",x.Status);Assert.Equal(original.GuestCount,x.GuestCount);});
            Assert.Equal(8,mergedMembers.Sum(x=>x.Seats));
            var mergedSource=mergedMembers.Single(x=>x.TableId==table);
            var mergedDestination=mergedMembers.Single(x=>x.TableId==mergeTarget);
            Assert.Equal(mergeSource.Version+1,mergedSource.Version);
            Assert.Equal(mergeDestination.Version+1,mergedDestination.Version);
            Assert.Equal(2L,await Sql("SELECT count(*) FROM public.dining_session_table_assignments WHERE session_id=@s AND released_at IS NULL",("s",session)));
            Assert.Equal(independent,mergedFloor.Single(x=>x.TableId==independentTable));
            Assert.Equal(originalCustomer,await dining.ReadSessionCustomerAsync(tenant,outlet,actor,session,ct));
            Assert.Equal(beforeMergeSnapshot,await TransferSnapshot());
            var mergedOrders=Assert.IsType<OrderPage>((await orders.ListAsync(tenant,outlet,actor,session,0,50,ct)).Data);
            Assert.Equal(originalOrder.Order,Assert.Single(mergedOrders.Orders));
            Assert.Equal(originalTickets,Assert.IsType<KotTicket[]>((await kot.OrderTicketsAsync(tenant,outlet,actor,order,ct)).Data).OrderBy(x=>x.Id).ToArray());
            Assert.Equal(beforeMergeSummary,await TransferSummary());
            // Even duplicate session IDs from linked tables must aggregate exactly once.
            var duplicateSummary=await orders.SessionSummariesAsync(tenant,outlet,actor,mergedMembers.Select(x=>x.SessionId!.Value).ToArray(),ct);
            Assert.Equal(200,duplicateSummary.StatusCode);
            Assert.Equal(beforeMergeSummary,Assert.Single(Assert.IsAssignableFrom<IEnumerable<SessionOrderSummary>>(duplicateSummary.Data)));
            Assert.Equal(409,(await dining.MergeAsync(tenant,outlet,actor,table,mergeTarget,mergedSource.Version,mergedDestination.Version,ct)).StatusCode);
            Assert.Equal(409,(await dining.ChangeAsync(tenant,outlet,actor,mergeTarget,LiveTableAction.Close,mergedDestination.Version,null,ct)).StatusCode);
            Assert.Equal(200,(await Send(dispatch,3)).StatusCode);
            Assert.Equal(409,(await Send(Guid.NewGuid(),3)).StatusCode);
            Assert.Equal(beforeMergeSnapshot,await TransferSnapshot());
            // WTR-2.7.4c: release a linked table without changing the visit.
            var beforeReleaseFloor=await dining.ReadAsync(tenant,outlet,actor,ct);
            var beforeReleaseSnapshot=await TransferSnapshot();
            var beforeReleaseSummary=await TransferSummary();
            Assert.Equal(400,(await dining.ReleaseAsync(tenant,outlet,actor,Guid.Empty,0,ct)).StatusCode);
            Assert.Equal(400,(await dining.ReleaseAsync(tenant,outlet,actor,mergeTarget,-1,ct)).StatusCode);
            Assert.Equal(409,(await dining.ReleaseAsync(tenant,outlet,actor,mergeTarget,mergedDestination.Version-1,ct)).StatusCode);
            Assert.Equal(409,(await dining.ReleaseAsync(tenant,outlet,actor,independentTable,independent.Version,ct)).StatusCode);
            Assert.Equal(409,(await dining.ReleaseAsync(tenant,outlet,actor,foreignTarget,0,ct)).StatusCode);
            await Assert.ThrowsAsync<LiveDiningAccessException>(()=>dining.ReleaseAsync(tenant,outlet,foreignActor,mergeTarget,mergedDestination.Version,ct));
            Assert.Equal(beforeReleaseFloor.OrderBy(x=>x.TableId).ToArray(),(await dining.ReadAsync(tenant,outlet,actor,ct)).OrderBy(x=>x.TableId).ToArray());
            Assert.Equal(beforeReleaseSnapshot,await TransferSnapshot());
            Assert.Equal(beforeReleaseSummary,await TransferSummary());

            // Capacity boundary: a 2-guest visit on a 4-seat + 1-seat group cannot
            // release the 4-seat member, but can release the 1-seat member.
            // Use an independent real session, not a direct guest-count mutation.
            var capacitySource=(Guid)(await Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(@o,@a,'Release capacity',4) RETURNING id",("o",outlet),("a",area)))!;
            Assert.Equal(204,(await dining.ChangeAsync(tenant,outlet,actor,capacitySource,LiveTableAction.Open,0,2,ct)).StatusCode);
            var capacityFloor=await dining.ReadAsync(tenant,outlet,actor,ct);
            var capacityStart=capacityFloor.Single(x=>x.TableId==capacitySource);
            var narrowStart=capacityFloor.Single(x=>x.TableId==narrowTarget);
            Assert.Equal(204,(await dining.MergeAsync(tenant,outlet,actor,capacitySource,narrowTarget,capacityStart.Version,narrowStart.Version,ct)).StatusCode);
            var capacityGroup=(await dining.ReadAsync(tenant,outlet,actor,ct)).Where(x=>x.SessionId==capacityStart.SessionId).OrderBy(x=>x.TableId).ToArray();
            Assert.Equal(2,capacityGroup.Length);
            var capacityLarge=capacityGroup.Single(x=>x.TableId==capacitySource);
            var capacitySmall=capacityGroup.Single(x=>x.TableId==narrowTarget);
            Assert.Equal(400,(await dining.ReleaseAsync(tenant,outlet,actor,capacitySource,capacityLarge.Version,ct)).StatusCode);
            Assert.Equal(capacityGroup,(await dining.ReadAsync(tenant,outlet,actor,ct)).Where(x=>x.SessionId==capacityStart.SessionId).OrderBy(x=>x.TableId).ToArray());
            Assert.Equal(204,(await dining.ReleaseAsync(tenant,outlet,actor,narrowTarget,capacitySmall.Version,ct)).StatusCode);
            var capacityRemaining=(await dining.ReadAsync(tenant,outlet,actor,ct)).Single(x=>x.TableId==capacitySource);
            Assert.Equal(204,(await dining.ChangeAsync(tenant,outlet,actor,capacitySource,LiveTableAction.Close,capacityRemaining.Version,null,ct)).StatusCode);

            Assert.Equal(204,(await dining.ReleaseAsync(tenant,outlet,actor,mergeTarget,mergedDestination.Version,ct)).StatusCode);
            var releasedFloor=await dining.ReadAsync(tenant,outlet,actor,ct);
            var releasedMember=releasedFloor.Single(x=>x.TableId==mergeTarget);
            var remainingMember=Assert.Single(releasedFloor.Where(x=>x.SessionId==session));
            Assert.Equal(table,remainingMember.TableId);
            Assert.Equal("occupied",remainingMember.Status);
            Assert.Equal(original.GuestCount,remainingMember.GuestCount);
            Assert.Equal(mergedSource.Version+1,remainingMember.Version);
            Assert.Equal("cleaning",releasedMember.Status);
            Assert.Null(releasedMember.SessionId);Assert.Null(releasedMember.GuestCount);
            Assert.Equal(mergedDestination.Version+1,releasedMember.Version);
            Assert.Equal(1L,await Sql("SELECT count(*) FROM public.dining_session_table_assignments WHERE session_id=@s AND released_at IS NULL",("s",session)));
            Assert.Equal(1L,await Sql("SELECT count(*) FROM public.dining_session_table_assignments WHERE session_id=@s AND table_id=@table AND released_at IS NOT NULL",("s",session),("table",mergeTarget)));
            Assert.Equal(originalCustomer,await dining.ReadSessionCustomerAsync(tenant,outlet,actor,session,ct));
            Assert.Equal(beforeReleaseSnapshot,await TransferSnapshot());
            Assert.Equal(beforeReleaseSummary,await TransferSummary());
            Assert.Equal(originalOrder.Order,Assert.Single(Assert.IsType<OrderPage>((await orders.ListAsync(tenant,outlet,actor,session,0,50,ct)).Data).Orders));
            Assert.Equal(originalTickets,Assert.IsType<KotTicket[]>((await kot.OrderTicketsAsync(tenant,outlet,actor,order,ct)).Data).OrderBy(x=>x.Id).ToArray());
            Assert.Equal(409,(await dining.ReleaseAsync(tenant,outlet,actor,mergeTarget,releasedMember.Version,ct)).StatusCode);
            Assert.Equal(409,(await dining.ReleaseAsync(tenant,outlet,actor,table,mergedSource.Version,ct)).StatusCode);
            Assert.Equal(409,(await dining.ReleaseAsync(tenant,outlet,actor,table,remainingMember.Version,ct)).StatusCode);
            Assert.Equal(409,(await dining.ChangeAsync(tenant,outlet,actor,mergeTarget,LiveTableAction.Open,releasedMember.Version,1,ct)).StatusCode);

            // A released table becomes reusable only after cleaning. Its next
            // visit must be isolated from the previous visit's customer/orders/KOT.
            Assert.Equal(204,(await dining.ChangeAsync(tenant,outlet,actor,mergeTarget,LiveTableAction.Ready,releasedMember.Version,null,ct)).StatusCode);
            var readyMember=(await dining.ReadAsync(tenant,outlet,actor,ct)).Single(x=>x.TableId==mergeTarget);
            Assert.Equal("available",readyMember.Status);Assert.Null(readyMember.SessionId);
            Assert.Equal(204,(await dining.ChangeAsync(tenant,outlet,actor,mergeTarget,LiveTableAction.Open,readyMember.Version,1,ct)).StatusCode);
            var reusedMember=(await dining.ReadAsync(tenant,outlet,actor,ct)).Single(x=>x.TableId==mergeTarget);
            Assert.NotNull(reusedMember.SessionId);Assert.NotEqual(session,reusedMember.SessionId);
            var reuseSession=reusedMember.SessionId!.Value;
            var reuseCustomer=await dining.ReadSessionCustomerAsync(tenant,outlet,actor,reuseSession,ct);
            Assert.True(reuseCustomer.SessionExists);Assert.Null(reuseCustomer.Customer);
            var reuseOrders=await orders.ListAsync(tenant,outlet,actor,reuseSession,0,50,ct);
            Assert.Equal(200,reuseOrders.StatusCode);Assert.Empty(Assert.IsType<OrderPage>(reuseOrders.Data).Orders);
            var reuseSummaryResult=await orders.SessionSummariesAsync(tenant,outlet,actor,new[]{reuseSession},ct);
            Assert.Equal(200,reuseSummaryResult.StatusCode);
            var reuseSummary=Assert.Single(Assert.IsAssignableFrom<IEnumerable<SessionOrderSummary>>(reuseSummaryResult.Data));
            Assert.NotNull(reuseSummary.OpenedAt);
            Assert.Equal(new SessionOrderSummary(reuseSession,"INR",0,0,0,0,0m,0m){OpenedAt=reuseSummary.OpenedAt},reuseSummary);
            Assert.Equal(409,(await dining.ReleaseAsync(tenant,outlet,actor,mergeTarget,releasedMember.Version,ct)).StatusCode);
            Assert.Equal(reusedMember,(await dining.ReadAsync(tenant,outlet,actor,ct)).Single(x=>x.TableId==mergeTarget));
            Assert.Equal(200,(await Send(dispatch,3)).StatusCode);
            Assert.Equal(409,(await Send(Guid.NewGuid(),3)).StatusCode);
            Assert.Equal(beforeReleaseSnapshot,await TransferSnapshot());
            Assert.Equal(beforeReleaseSummary,await TransferSummary());
            Assert.Equal(204,(await dining.ChangeAsync(tenant,outlet,actor,mergeTarget,LiveTableAction.Close,reusedMember.Version,null,ct)).StatusCode);
            Assert.Equal(204,(await dining.ChangeAsync(tenant,outlet,actor,independentTable,LiveTableAction.Close,independent.Version,null,ct)).StatusCode);
            Assert.Equal(beforeReleaseSnapshot,await TransferSnapshot());
            Assert.Equal(beforeReleaseSummary,await TransferSummary());
            // WTR-2.7.4d: independent visit with ordering rounds on each side of
            // physical table changes. Cancel its drafts before closure so the
            // existing confirmed-order billing acceptance remains independent.
            var journeyA=(Guid)(await Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(@o,@a,'Journey A',4) RETURNING id",("o",outlet),("a",area)))!;
            var journeyB=(Guid)(await Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(@o,@a,'Journey B',4) RETURNING id",("o",outlet),("a",area)))!;
            var journeyC=(Guid)(await Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(@o,@a,'Journey C',4) RETURNING id",("o",outlet),("a",area)))!;
            Assert.Equal(204,(await dining.ChangeAsync(tenant,outlet,actor,journeyA,LiveTableAction.Open,0,2,ct,new(customerPhone,"Do not replace saved name"))).StatusCode);
            async Task<LiveTableDto> JourneyTable(Guid id)=>(await dining.ReadAsync(tenant,outlet,actor,ct)).Single(x=>x.TableId==id);
            var journeySession=(await JourneyTable(journeyA)).SessionId!.Value;
            Assert.NotEqual(session,journeySession);
            Assert.Equal(originalCustomer,await dining.ReadSessionCustomerAsync(tenant,outlet,actor,journeySession,ct));
            Assert.Equal(customerId,await Sql("SELECT customer_id FROM public.dining_session_customers WHERE session_id=@s",("s",journeySession)));
            var journeyRounds=new List<(Guid Id,OrderHeader Header,Guid Item,int Quantity,string Notes)>();
            async Task AddJourneyRound(Guid selected,int quantity){
                var selectedRow=await JourneyTable(selected);
                Assert.Equal(journeySession,selectedRow.SessionId);
                var id=Guid.NewGuid();var item=Guid.NewGuid();var note="Round "+(journeyRounds.Count+1);
                Assert.Equal(201,(await orders.CreateAsync(tenant,outlet,actor,journeySession,id,ct)).StatusCode);
                Assert.Equal(200,(await orders.CreateAsync(tenant,outlet,actor,journeySession,id,ct)).StatusCode);
                Assert.Equal(200,(await orders.ChangeItemAsync(tenant,outlet,actor,id,item,menuB,0,quantity,note,OrderItemAction.Add,ct)).StatusCode);
                var saved=Assert.IsType<OrderDetails>((await orders.DetailsAsync(tenant,outlet,actor,id,ct)).Data);
                journeyRounds.Add((id,saved.Order,item,quantity,note));
            }
            async Task VerifyJourney(){
                var listed=Assert.IsType<OrderPage>((await orders.ListAsync(tenant,outlet,actor,journeySession,0,50,ct)).Data);
                Assert.Equal(journeyRounds.Select(x=>x.Id).OrderBy(x=>x).ToArray(),listed.Orders.Select(x=>x.Id).OrderBy(x=>x).ToArray());
                foreach(var round in journeyRounds){
                    var saved=Assert.IsType<OrderDetails>((await orders.DetailsAsync(tenant,outlet,actor,round.Id,ct)).Data);
                    Assert.Equal(round.Header,saved.Order);var line=Assert.Single(saved.Items);
                    Assert.Equal(round.Item,line.Id);Assert.Equal(round.Quantity,line.Quantity);Assert.Equal(round.Notes,line.Notes);
                    Assert.Equal(100m*round.Quantity,saved.Subtotal);
                    Assert.Empty(Assert.IsType<KotTicket[]>((await kot.OrderTicketsAsync(tenant,outlet,actor,round.Id,ct)).Data));
                }
                var summaryResult=await orders.SessionSummariesAsync(tenant,outlet,actor,new[]{journeySession},ct);
                Assert.Equal(200,summaryResult.StatusCode);
                {var got=Assert.Single(Assert.IsAssignableFrom<IEnumerable<SessionOrderSummary>>(summaryResult.Data));Assert.NotNull(got.OpenedAt);Assert.Equal(new SessionOrderSummary(journeySession,"INR",journeyRounds.Count,0,0,0,100m*journeyRounds.Sum(x=>x.Quantity),0m) with {OpenedAt=got.OpenedAt},got);}
                Assert.Equal(originalCustomer,await dining.ReadSessionCustomerAsync(tenant,outlet,actor,journeySession,ct));
                Assert.Equal(1L,await Sql("SELECT count(*) FROM public.restaurant_customers WHERE tenant_id=@t AND phone=@p",("t",tenant),("p",customerPhone)));
                Assert.Equal(beforeReleaseSnapshot,await TransferSnapshot());Assert.Equal(beforeReleaseSummary,await TransferSummary());
            }
            await AddJourneyRound(journeyA,1);await VerifyJourney();
            Assert.Equal(204,(await dining.TransferAsync(tenant,outlet,actor,journeyA,journeyB,(await JourneyTable(journeyA)).Version,0,ct)).StatusCode);
            await AddJourneyRound(journeyB,2);await VerifyJourney();
            Assert.Equal(204,(await dining.MergeAsync(tenant,outlet,actor,journeyB,journeyC,(await JourneyTable(journeyB)).Version,0,ct)).StatusCode);
            await AddJourneyRound(journeyC,3);await VerifyJourney();
            Assert.Equal(204,(await dining.ReleaseAsync(tenant,outlet,actor,journeyB,(await JourneyTable(journeyB)).Version,ct)).StatusCode);
            await AddJourneyRound(journeyC,4);await VerifyJourney();
            var releasedJourney=await JourneyTable(journeyB);
            Assert.Equal(204,(await dining.ChangeAsync(tenant,outlet,actor,journeyB,LiveTableAction.Ready,releasedJourney.Version,null,ct)).StatusCode);
            Assert.Equal(204,(await dining.ChangeAsync(tenant,outlet,actor,journeyB,LiveTableAction.Open,(await JourneyTable(journeyB)).Version,1,ct)).StatusCode);
            var nextJourney=await JourneyTable(journeyB);var nextJourneySession=nextJourney.SessionId!.Value;
            Assert.NotEqual(journeySession,nextJourneySession);
            Assert.Null((await dining.ReadSessionCustomerAsync(tenant,outlet,actor,nextJourneySession,ct)).Customer);
            Assert.Empty(Assert.IsType<OrderPage>((await orders.ListAsync(tenant,outlet,actor,nextJourneySession,0,50,ct)).Data).Orders);
            Assert.Equal(409,(await orders.CreateAsync(tenant,outlet,actor,nextJourneySession,journeyRounds[0].Id,ct)).StatusCode);
            await VerifyJourney();
            // Resolve the draft rounds through the real cancellation API; preserve their history.
            foreach(var round in journeyRounds)
                Assert.Equal(200,(await orders.CancelAsync(tenant,outlet,actor,round.Id,round.Header.Version,"Fixture visit ended",ct)).StatusCode);
            var cancelledSummary=await orders.SessionSummariesAsync(tenant,outlet,actor,new[]{journeySession},ct);
            {var got=Assert.Single(Assert.IsAssignableFrom<IEnumerable<SessionOrderSummary>>(cancelledSummary.Data));Assert.NotNull(got.OpenedAt);Assert.Equal(new SessionOrderSummary(journeySession,"INR",0,0,journeyRounds.Count,0,0m,0m) with {OpenedAt=got.OpenedAt},got);}
            Assert.Equal(204,(await dining.ChangeAsync(tenant,outlet,actor,journeyC,LiveTableAction.Close,(await JourneyTable(journeyC)).Version,null,ct)).StatusCode);
            Assert.Equal(409,(await orders.CreateAsync(tenant,outlet,actor,journeySession,Guid.NewGuid(),ct)).StatusCode);
            Assert.Equal(204,(await dining.ChangeAsync(tenant,outlet,actor,journeyB,LiveTableAction.Close,nextJourney.Version,null,ct)).StatusCode);
            Assert.Equal(beforeReleaseSnapshot,await TransferSnapshot());
            // WTR-2.7.4f: race independent connections on the same outlet.
            // No direct writes to business state: every mutation uses the repository.
            async Task<Guid> RaceTable(string label)=>(Guid)(await Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(@o,@a,@n,4) RETURNING id",("o",outlet),("a",area),("n",label)))!;
            async Task<LiveTableDto> RaceOpen(Guid id){
                Assert.Equal(204,(await dining.ChangeAsync(tenant,outlet,actor,id,LiveTableAction.Open,0,2,ct)).StatusCode);
                return await JourneyTable(id);
            }
            async Task AssertRaceAssignments(Guid visit,int expected){
                var members=(await dining.ReadAsync(tenant,outlet,actor,ct)).Where(x=>x.SessionId==visit).ToArray();
                Assert.Equal(expected,members.Length);Assert.All(members,x=>Assert.Equal("occupied",x.Status));
                Assert.Equal((long)expected,await Sql("SELECT count(*) FROM public.dining_session_table_assignments WHERE session_id=@s AND released_at IS NULL",("s",visit)));
                Assert.Equal(0L,await Sql("SELECT count(*) FROM (SELECT table_id FROM public.dining_session_table_assignments WHERE outlet_id=@o AND released_at IS NULL GROUP BY table_id HAVING count(*)>1) x",("o",outlet)));
            }
            async Task RaceClose(Guid visit){
                var member=(await dining.ReadAsync(tenant,outlet,actor,ct)).First(x=>x.SessionId==visit);
                Assert.Equal(204,(await dining.ChangeAsync(tenant,outlet,actor,member.TableId,LiveTableAction.Close,member.Version,null,ct)).StatusCode);
                await AssertRaceAssignments(visit,0);
            }
            var raceSource=await RaceOpen(await RaceTable("Race source"));
            var raceDestA=await RaceTable("Race destination A");var raceDestB=await RaceTable("Race destination B");
            var raceVisit=raceSource.SessionId!.Value;
            var competingTransfers=await Task.WhenAll(
                dining.TransferAsync(tenant,outlet,actor,raceSource.TableId,raceDestA,raceSource.Version,0,ct),
                dining.TransferAsync(tenant,outlet,actor,raceSource.TableId,raceDestB,raceSource.Version,0,ct));
            Assert.Equal(new[]{204,409},competingTransfers.Select(x=>x.StatusCode).OrderBy(x=>x).ToArray());
            await AssertRaceAssignments(raceVisit,1);
            var raceWinner=(await dining.ReadAsync(tenant,outlet,actor,ct)).Single(x=>x.SessionId==raceVisit);
            var raceOther=await RaceOpen(await RaceTable("Competing session"));
            var sharedDestination=await RaceTable("Shared destination");
            var competingClaims=await Task.WhenAll(
                dining.TransferAsync(tenant,outlet,actor,raceWinner.TableId,sharedDestination,raceWinner.Version,0,ct),
                dining.TransferAsync(tenant,outlet,actor,raceOther.TableId,sharedDestination,raceOther.Version,0,ct));
            Assert.Equal(new[]{204,409},competingClaims.Select(x=>x.StatusCode).OrderBy(x=>x).ToArray());
            await AssertRaceAssignments(raceVisit,1);await AssertRaceAssignments(raceOther.SessionId!.Value,1);
            var activeRace=(await dining.ReadAsync(tenant,outlet,actor,ct)).Single(x=>x.SessionId==raceVisit);
            var mergeRaceTarget=await RaceTable("Race merge");var moveRaceTarget=await RaceTable("Race move");
            var mixedRace=await Task.WhenAll(
                dining.MergeAsync(tenant,outlet,actor,activeRace.TableId,mergeRaceTarget,activeRace.Version,0,ct),
                dining.TransferAsync(tenant,outlet,actor,activeRace.TableId,moveRaceTarget,activeRace.Version,0,ct));
            Assert.Equal(new[]{204,409},mixedRace.Select(x=>x.StatusCode).OrderBy(x=>x).ToArray());
            await AssertRaceAssignments(raceVisit,mixedRace[0].StatusCode==204?2:1);
            var raceMembers=(await dining.ReadAsync(tenant,outlet,actor,ct)).Where(x=>x.SessionId==raceVisit).ToArray();
            if(raceMembers.Length==1){
                var added=await RaceTable("Race release partner");
                Assert.Equal(204,(await dining.MergeAsync(tenant,outlet,actor,raceMembers[0].TableId,added,raceMembers[0].Version,0,ct)).StatusCode);
                raceMembers=(await dining.ReadAsync(tenant,outlet,actor,ct)).Where(x=>x.SessionId==raceVisit).ToArray();
            }
            var releaseRaceTarget=await RaceTable("Race release transfer");
            var releaseRace=await Task.WhenAll(
                dining.ReleaseAsync(tenant,outlet,actor,raceMembers[0].TableId,raceMembers[0].Version,ct),
                dining.TransferAsync(tenant,outlet,actor,raceMembers[1].TableId,releaseRaceTarget,raceMembers[1].Version,0,ct));
            Assert.Equal(new[]{204,409},releaseRace.Select(x=>x.StatusCode).OrderBy(x=>x).ToArray());
            await AssertRaceAssignments(raceVisit,releaseRace[0].StatusCode==204?1:2);
            await RaceClose(raceVisit);await RaceClose(raceOther.SessionId.Value);

            // Order creation and transfer serialize without changing the session ID.
            var orderRaceSource=await RaceOpen(await RaceTable("Order race source"));
            var orderRaceDestination=await RaceTable("Order race destination");
            var orderRaceVisit=orderRaceSource.SessionId!.Value;var raceOrderId=Guid.NewGuid();
            var raceCreate=orders.CreateAsync(tenant,outlet,actor,orderRaceVisit,raceOrderId,ct);
            var raceTransfer=dining.TransferAsync(tenant,outlet,actor,orderRaceSource.TableId,orderRaceDestination,orderRaceSource.Version,0,ct);
            await Task.WhenAll(raceCreate,raceTransfer);
            Assert.Equal(201,(await raceCreate).StatusCode);Assert.Equal(204,(await raceTransfer).StatusCode);
            Assert.Equal(orderRaceVisit,Assert.Single(Assert.IsType<OrderPage>((await orders.ListAsync(tenant,outlet,actor,orderRaceVisit,0,50,ct)).Data).Orders).SessionId);
            Assert.Equal(200,(await orders.CancelAsync(tenant,outlet,actor,raceOrderId,0,"Race fixture resolved",ct)).StatusCode);
            await RaceClose(orderRaceVisit);

            // Close and create are mutually exclusive: no orphaned active order.
            var closeRaceSource=await RaceOpen(await RaceTable("Close race"));
            var closeRaceVisit=closeRaceSource.SessionId!.Value;var closeRaceOrder=Guid.NewGuid();
            var createAgainstClose=orders.CreateAsync(tenant,outlet,actor,closeRaceVisit,closeRaceOrder,ct);
            var closeAgainstCreate=dining.ChangeAsync(tenant,outlet,actor,closeRaceSource.TableId,LiveTableAction.Close,closeRaceSource.Version,null,ct);
            await Task.WhenAll(createAgainstClose,closeAgainstCreate);
            if((await createAgainstClose).StatusCode==201){
                Assert.Equal(409,(await closeAgainstCreate).StatusCode);
                Assert.Equal(200,(await orders.CancelAsync(tenant,outlet,actor,closeRaceOrder,0,"Race fixture resolved",ct)).StatusCode);
                await RaceClose(closeRaceVisit);
            }else{
                Assert.Equal(409,(await createAgainstClose).StatusCode);Assert.Equal(204,(await closeAgainstCreate).StatusCode);
                Assert.Equal(0L,await Sql("SELECT count(*) FROM public.restaurant_orders WHERE id=@id",("id",closeRaceOrder)));
            }
            await AssertRaceAssignments(closeRaceVisit,0);
            // Concurrent forbidden mutation must not win even when authorized work runs.
            var authRaceSource=await RaceOpen(await RaceTable("Authorization race"));
            var authRaceDestination=await RaceTable("Authorization destination");
            var authRaceForbidden=Assert.ThrowsAsync<LiveDiningAccessException>(()=>dining.TransferAsync(tenant,outlet,foreignActor,authRaceSource.TableId,authRaceDestination,authRaceSource.Version,0,ct));
            var authRaceAllowed=dining.TransferAsync(tenant,outlet,actor,authRaceSource.TableId,authRaceDestination,authRaceSource.Version,0,ct);
            await Task.WhenAll(authRaceForbidden,authRaceAllowed);
            Assert.Equal(204,(await authRaceAllowed).StatusCode);
            await RaceClose(authRaceSource.SessionId!.Value);
            Assert.Equal(beforeReleaseSnapshot,await TransferSnapshot());
            Assert.Equal(beforeReleaseSummary,await TransferSummary());
            // WTR-2.7.4g: prove actual contention using pg_blocking_pids,
            // rather than assuming Task.WhenAll implies simultaneous DB execution.
            async Task WaitForBlocked(int blocker,int expected){
                using var limit=CancellationTokenSource.CreateLinkedTokenSource(ct);
                limit.CancelAfter(TimeSpan.FromSeconds(15));
                while(true){
                    var waiting=(long)(await Sql("SELECT count(*) FROM pg_stat_activity WHERE @pid=ANY(pg_blocking_pids(pid))",("pid",blocker)))!;
                    if(waiting>=expected)return;
                    await Task.Delay(25,limit.Token);
                }
            }
            var barrierSource=await RaceOpen(await RaceTable("Barrier source"));
            var barrierA=await RaceTable("Barrier A");var barrierB=await RaceTable("Barrier B");
            await using(var gate=new NpgsqlConnection(connection)){
                await gate.OpenAsync(ct);
                await using var tx=await gate.BeginTransactionAsync(ct);
                await using(var hold=new NpgsqlCommand("SELECT pg_advisory_xact_lock(hashtextextended(@outlet::text,0))",gate,tx)){
                    hold.Parameters.AddWithValue("outlet",outlet);
                    await hold.ExecuteNonQueryAsync(ct);
                }
                var firstBlocked=dining.TransferAsync(tenant,outlet,actor,barrierSource.TableId,barrierA,barrierSource.Version,0,ct);
                var secondBlocked=dining.TransferAsync(tenant,outlet,actor,barrierSource.TableId,barrierB,barrierSource.Version,0,ct);
                try{
                    // PostgreSQL may report the first queued waiter as the soft
                    // blocker of the second. Count both direct and indirect waiters.
                    using var limit=CancellationTokenSource.CreateLinkedTokenSource(ct);
                    limit.CancelAfter(TimeSpan.FromSeconds(15));
                    while(true){
                        var queued=(long)(await Sql("""
                            WITH RECURSIVE waiting(pid) AS (
                              SELECT pid FROM pg_stat_activity WHERE @pid=ANY(pg_blocking_pids(pid))
                              UNION
                              SELECT a.pid FROM pg_stat_activity a JOIN waiting w ON w.pid=ANY(pg_blocking_pids(a.pid))
                            ) SELECT count(*) FROM waiting
                            """,("pid",gate.ProcessID)))!;
                        if(queued>=2)break;
                        await Task.Delay(25,limit.Token);
                    }
                    Assert.False(firstBlocked.IsCompleted);Assert.False(secondBlocked.IsCompleted);
                }finally{await tx.RollbackAsync(CancellationToken.None);}
                var barrierResults=await Task.WhenAll(firstBlocked,secondBlocked);
                Assert.Equal(new[]{204,409},barrierResults.Select(x=>x.StatusCode).OrderBy(x=>x).ToArray());
            }
            await AssertRaceAssignments(barrierSource.SessionId!.Value,1);
            await RaceClose(barrierSource.SessionId.Value);

            // Revocation commits while the mutation is queued at the tenant
            // authorization guard. The request must evaluate fresh membership
            // after acquiring the shared tenant lock, not reuse stale grants.
            var lifecycleRevokedActor=Guid.NewGuid();
            await Sql("INSERT INTO auth.users(id,email) VALUES(@a,@email)",("a",lifecycleRevokedActor),("email",lifecycleRevokedActor+"@example.invalid"));
            try{
                await Sql("INSERT INTO public.tenant_members(tenant_id,user_id,role) VALUES(@t,@a,'owner')",("t",tenant),("a",lifecycleRevokedActor));
                var revocationSource=await RaceOpen(await RaceTable("Revocation source"));
                var revocationDestination=await RaceTable("Revocation destination");
                Assert.Contains(await dining.ReadAsync(tenant,outlet,lifecycleRevokedActor,ct),x=>x.TableId==revocationSource.TableId);
                await using(var gate=new NpgsqlConnection(connection)){
                    await gate.OpenAsync(ct);
                    await using var tx=await gate.BeginTransactionAsync(ct);
                    await using(var hold=new NpgsqlCommand("SELECT id FROM public.tenants WHERE id=@tenant FOR UPDATE",gate,tx)){
                        hold.Parameters.AddWithValue("tenant",tenant);await hold.ExecuteScalarAsync(ct);
                    }
                    var queuedMutation=dining.TransferAsync(tenant,outlet,lifecycleRevokedActor,revocationSource.TableId,revocationDestination,revocationSource.Version,0,ct);
                    try{
                        await WaitForBlocked(gate.ProcessID,1);
                        Assert.False(queuedMutation.IsCompleted);
                        await using var revoke=new NpgsqlCommand("UPDATE public.tenant_members SET is_active=false WHERE tenant_id=@tenant AND user_id=@actor",gate,tx);
                        revoke.Parameters.AddWithValue("tenant",tenant);revoke.Parameters.AddWithValue("actor",lifecycleRevokedActor);
                        Assert.Equal(1,await revoke.ExecuteNonQueryAsync(ct));
                        await tx.CommitAsync(ct);
                    }catch{try{await tx.RollbackAsync(CancellationToken.None);}catch(InvalidOperationException){}throw;}
                    await Assert.ThrowsAsync<LiveDiningAccessException>(()=>queuedMutation);
                }
                Assert.Equal(revocationSource,await JourneyTable(revocationSource.TableId));
                Assert.Equal("available",(await JourneyTable(revocationDestination)).Status);
                await AssertRaceAssignments(revocationSource.SessionId!.Value,1);
                await RaceClose(revocationSource.SessionId.Value);
            }finally{
                await Sql("DELETE FROM public.tenant_members WHERE tenant_id=@t AND user_id=@a",("t",tenant),("a",lifecycleRevokedActor));
                await Sql("DELETE FROM auth.users WHERE id=@a",("a",lifecycleRevokedActor));
            }

            // Force an assignment INSERT failure after the original assignment
            // was released. The unique-violation handler must roll everything back.
            var rollbackSource=await RaceOpen(await RaceTable("Rollback source"));
            var rollbackDestination=await RaceTable("Rollback destination");
            var rollbackVisit=rollbackSource.SessionId!.Value;
            var rollbackBefore=await dining.ReadAsync(tenant,outlet,actor,ct);
            await Sql("CREATE FUNCTION public.wtr_lifecycle_fixture_fail() RETURNS trigger LANGUAGE plpgsql AS $wtr$ BEGIN IF NEW.table_id::text=TG_ARGV[0] THEN RAISE EXCEPTION 'fixture assignment failure' USING ERRCODE='23505'; END IF; RETURN NEW; END; $wtr$");
            try{
                await Sql("CREATE TRIGGER wtr_lifecycle_fixture_fail BEFORE INSERT ON public.dining_session_table_assignments FOR EACH ROW EXECUTE FUNCTION public.wtr_lifecycle_fixture_fail('"+rollbackDestination.ToString("D")+"')");
                Assert.Equal(409,(await dining.TransferAsync(tenant,outlet,actor,rollbackSource.TableId,rollbackDestination,rollbackSource.Version,0,ct)).StatusCode);
                Assert.Equal(rollbackBefore.OrderBy(x=>x.TableId).ToArray(),(await dining.ReadAsync(tenant,outlet,actor,ct)).OrderBy(x=>x.TableId).ToArray());
                Assert.Equal(0L,await Sql("SELECT count(*) FROM public.dining_session_table_assignments WHERE session_id=@s AND released_at IS NOT NULL",("s",rollbackVisit)));
                await AssertRaceAssignments(rollbackVisit,1);
            }finally{
                await Sql("DROP TRIGGER IF EXISTS wtr_lifecycle_fixture_fail ON public.dining_session_table_assignments");
                await Sql("DROP FUNCTION IF EXISTS public.wtr_lifecycle_fixture_fail()");
            }
            Assert.Equal(204,(await dining.TransferAsync(tenant,outlet,actor,rollbackSource.TableId,rollbackDestination,rollbackSource.Version,0,ct)).StatusCode);
            await AssertRaceAssignments(rollbackVisit,1);
            Assert.Equal(rollbackDestination,(await dining.ReadAsync(tenant,outlet,actor,ct)).Single(x=>x.SessionId==rollbackVisit).TableId);
            await RaceClose(rollbackVisit);
            Assert.Equal(beforeReleaseSnapshot,await TransferSnapshot());
            Assert.Equal(beforeReleaseSummary,await TransferSummary());
            // Exercise the lifecycle against the same committed dispatch.
            var page=Assert.IsType<KotPage>((await kot.ListAsync(tenant,outlet,actor,null,"queued",0,1,ct)).Data);
            Assert.True(page.HasMore);
            Assert.Equal(0,page.Offset);
            Assert.Equal(1,page.Limit);
            var second=Assert.IsType<KotPage>((await kot.ListAsync(tenant,outlet,actor,null,"queued",1,1,ct)).Data);
            Assert.False(second.HasMore);
            Assert.NotEqual(Assert.Single(page.Tickets).Id,Assert.Single(second.Tickets).Id);
            var hot=Assert.Single(Assert.IsType<KotPage>((await kot.ListAsync(tenant,outlet,actor,stationA,"queued",0,50,ct)).Data).Tickets);
            async Task<KotDetail> Detail()=>Assert.IsType<KotDetail>((await kot.DetailAsync(tenant,outlet,actor,hot.Id,ct)).Data);
            // An authorized owner of another outlet cannot discover or mutate this ticket.
            Assert.Empty(Assert.IsType<KotPage>((await kot.ListAsync(tenant,other,actor,null,null,0,50,ct)).Data).Tickets);
            Assert.Equal(404,(await kot.DetailAsync(tenant,other,actor,hot.Id,ct)).StatusCode);
            Assert.Equal(404,(await kot.EventsAsync(tenant,other,actor,hot.Id,0,50,ct)).StatusCode);
            Assert.Equal(404,(await kot.TransitionAsync(tenant,other,actor,hot.Id,0,"start",ct)).StatusCode);
            Assert.Equal(404,(await kot.DispatchAsync(tenant,other,actor,order,dispatch,3,ct)).StatusCode);
            async Task Denied(Guid t,Guid o,Guid a){
                await Assert.ThrowsAsync<LiveDiningAccessException>(()=>kot.ListAsync(t,o,a,null,null,0,50,ct));
                await Assert.ThrowsAsync<LiveDiningAccessException>(()=>kot.DetailAsync(t,o,a,hot.Id,ct));
                await Assert.ThrowsAsync<LiveDiningAccessException>(()=>kot.EventsAsync(t,o,a,hot.Id,0,50,ct));
                await Assert.ThrowsAsync<LiveDiningAccessException>(()=>kot.TransitionAsync(t,o,a,hot.Id,0,"start",ct));
                await Assert.ThrowsAsync<LiveDiningAccessException>(()=>kot.DispatchAsync(t,o,a,order,dispatch,3,ct));
            }
            await Denied(Guid.NewGuid(),outlet,actor);
            await Denied(tenant,outlet,Guid.NewGuid());
            await Sql("UPDATE public.outlets SET is_active=false WHERE id=@o",("o",outlet));
            try{await Denied(tenant,outlet,actor);}
            finally{await Sql("UPDATE public.outlets SET is_active=true WHERE id=@o",("o",outlet));}
            Assert.Equal(2L,await Count("restaurant_kot_events"));
            var before=await Detail();
            Assert.Equal(order,before.OrderId);
            Assert.Equal(session,before.SessionId);
            Assert.Equal(hot,before.Ticket);
            Assert.Equal("Less spicy",Assert.Single(before.Lines).Notes);
            Assert.Equal(1,before.KotNumber);
            Assert.Equal("KOT transfer",before.PlaceLabel);
            Assert.NotNull(before.SentAt);
            Task<KotResult> Move(string action,long version)=>kot.TransitionAsync(tenant,outlet,actor,hot.Id,version,action,ct);
            Assert.Equal(400,(await Move("unknown",0)).StatusCode);
            Assert.Equal(400,(await Move("start",-1)).StatusCode);
            Assert.Equal(409,(await Move("ready",0)).StatusCode);
            Assert.Equal(409,(await Move("start",1)).StatusCode);
            // Force an audit collision after the status update; transaction must roll back.
            await Sql("INSERT INTO public.restaurant_kot_events(ticket_id,order_id,tenant_id,outlet_id,version,event_type,actor_id) VALUES(@id,@order,@t,@o,1,'preparing',@a)",("id",hot.Id),("order",order),("t",tenant),("o",outlet),("a",actor));
            Assert.Equal(409,(await Move("start",0)).StatusCode);
            Assert.Equal(hot,(await Detail()).Ticket);
            await Sql("DELETE FROM public.restaurant_kot_events WHERE ticket_id=@id AND version=1",("id",hot.Id));
            var starts=await Task.WhenAll(Move("start",0),Move("start",0));
            Assert.Equal(new[]{200,409},starts.Select(x=>x.StatusCode).OrderBy(x=>x).ToArray());
            Assert.Equal(hot with {Status="preparing",Version=1},(await Detail()).Ticket);
            Assert.Equal(409,(await Move("ready",0)).StatusCode);
            Assert.Equal(hot with {Status="ready",Version=2},Assert.IsType<KotTicket>((await Move("ready",1)).Data));
            Assert.Equal(hot with {Status="served",Version=3},Assert.IsType<KotTicket>((await Move("serve",2)).Data));
            Assert.Equal(409,(await Move("serve",3)).StatusCode);
            Assert.Equal(409,(await Move("start",3)).StatusCode);
            Assert.Equal(hot with {Status="served",Version=3},(await Detail()).Ticket);
            Assert.Equal("served",Assert.Single(Assert.IsType<KotTicket[]>((await kot.OrderTicketsAsync(tenant,outlet,actor,order,ct)).Data).Where(t=>t.Id==hot.Id)).Status);
            Assert.Equal(before.Lines.Select(x=>(x.Id,x.ItemName,x.Quantity,x.Notes)),(await Detail()).Lines.Select(x=>(x.Id,x.ItemName,x.Quantity,x.Notes)));
            var audit=await kot.EventsAsync(tenant,outlet,actor,hot.Id,0,2,ct);
            Assert.Equal(200,audit.StatusCode);
            var json=System.Text.Json.JsonSerializer.SerializeToElement(audit.Data,new System.Text.Json.JsonSerializerOptions(System.Text.Json.JsonSerializerDefaults.Web));
            Assert.True(json.GetProperty("hasMore").GetBoolean());
            Assert.Equal(new[]{"queued","preparing"},json.GetProperty("events").EnumerateArray().Select(x=>x.GetProperty("eventType").GetString()).ToArray());
            var tail=await kot.EventsAsync(tenant,outlet,actor,hot.Id,2,2,ct);
            Assert.Equal(200,tail.StatusCode);
            var tailJson=System.Text.Json.JsonSerializer.SerializeToElement(tail.Data,new System.Text.Json.JsonSerializerOptions(System.Text.Json.JsonSerializerDefaults.Web));
            Assert.False(tailJson.GetProperty("hasMore").GetBoolean());
            Assert.Equal(new[]{"ready","served"},tailJson.GetProperty("events").EnumerateArray().Select(x=>x.GetProperty("eventType").GetString()).ToArray());
            Assert.Equal(new long[]{2,3},tailJson.GetProperty("events").EnumerateArray().Select(x=>x.GetProperty("version").GetInt64()).ToArray());
            Assert.All(tailJson.GetProperty("events").EnumerateArray(),x=>Assert.Equal(actor,x.GetProperty("actorId").GetGuid()));
            Assert.Equal(5L,await Count("restaurant_kot_events"));
            Assert.Equal(400,(await kot.ListAsync(tenant,outlet,actor,null,"invalid",0,50,ct)).StatusCode);
            Assert.Equal(400,(await kot.ListAsync(tenant,outlet,actor,null,null,-1,50,ct)).StatusCode);
            Assert.Equal(400,(await kot.EventsAsync(tenant,outlet,actor,hot.Id,0,101,ct)).StatusCode);
            Assert.Equal(404,(await kot.DetailAsync(tenant,outlet,actor,Guid.NewGuid(),ct)).StatusCode);
            // Billing acceptance: use the same real confirmed order and serve the remaining ticket.
            var cold=Assert.Single(Assert.IsType<KotPage>((await kot.ListAsync(tenant,outlet,actor,stationB,"queued",0,50,ct)).Data).Tickets);
            Assert.Equal(200,(await kot.TransitionAsync(tenant,outlet,actor,cold.Id,0,"start",ct)).StatusCode);
            Assert.Equal(200,(await kot.TransitionAsync(tenant,outlet,actor,cold.Id,1,"ready",ct)).StatusCode);
            Assert.Equal(200,(await kot.TransitionAsync(tenant,outlet,actor,cold.Id,2,"serve",ct)).StatusCode);
            var billing=new BillingRepository(config);
            var scope=new BillingScope(tenant,outlet,actor);
            var request=new BillPreviewRequest(order,3,Array.Empty<RequestedItemDiscount>(),null);
            Assert.Equal(BillingOutcome.Unavailable,(await billing.PreviewAsync(scope,request,ct)).Outcome);
            var prefix=$"Billing:Policies:{tenant:D}:{outlet:D}:";
            config[prefix+"Approved"]="true";
            config[prefix+"Receipt:Approved"]="true";
            config[prefix+"Receipt:Series"]="TEST";
            config[prefix+"Receipt:SellerLegalName"]="Test seller";
            config[prefix+"Receipt:SellerAddress"]="Test address";
            config[prefix+"Receipt:Gstin"]="TESTGSTIN";
            var taxCategory=(string)(await Sql("SELECT tax_category FROM public.restaurant_order_items WHERE order_id=@id LIMIT 1",("id",order)))!;
            var tax=prefix+"Categories:"+taxCategory+":";
            config[tax+"Treatment"]="IntraState";config[tax+"PriceMode"]="Exclusive";
            config[tax+"CgstBps"]="250";config[tax+"SgstBps"]="250";config[tax+"IgstBps"]="0";
            var preview=Assert.IsType<BillPreview>((await billing.PreviewAsync(scope,request,ct)).Data);
            Assert.Equal(31500L,preview.Totals.TotalMinor);
            Assert.Equal(0L,await Count("restaurant_bills"));
            Assert.Equal(BillingOutcome.NotFound,(await billing.ByOrderAsync(scope,order,ct)).Outcome);
            var issue=new BillIssueRequest(request,Guid.NewGuid(),preview.PreviewFingerprint);
            // An unmapped consolidated visit cannot fall through to per-order checkout.
            var consolidatedOrder=(Guid)(await Sql("""
                WITH visit AS (
                    INSERT INTO public.dining_sessions(tenant_id,outlet_id,table_id,guest_count,opened_by,billing_mode)
                    SELECT @t,@o,table_id,2,@a,'session' FROM public.dining_sessions WHERE id=@s RETURNING id
                )
                INSERT INTO public.restaurant_orders(tenant_id,outlet_id,session_id,status,version,created_by)
                SELECT @t,@o,id,'confirmed',3,@a FROM visit RETURNING id
                """,("t",tenant),("o",outlet),("a",actor),("s",session)))!;
            var partialPreview=request with {OrderId=consolidatedOrder};
            var partialIssue=issue with {Preview=partialPreview,OperationId=Guid.NewGuid()};
            Assert.Equal("order_not_eligible",(await billing.PreviewAsync(scope,partialPreview,ct)).ErrorCode);
            Assert.Equal("order_not_eligible",(await billing.IssueAsync(scope,partialIssue,ct)).ErrorCode);
            foreach(var relation in new[]{"restaurant_bills","restaurant_bill_lines","restaurant_bill_orders","restaurant_bill_events","restaurant_bill_sequences"})
                Assert.Equal(0L,(long)(await Sql("SELECT count(*) FROM public."+relation+" WHERE outlet_id=@o",("o",outlet)))!);
            await Sql("WITH removed AS (DELETE FROM public.restaurant_orders WHERE id=@id RETURNING session_id) DELETE FROM public.dining_sessions WHERE id IN (SELECT session_id FROM removed)",("id",consolidatedOrder));
            Assert.Equal(BillingOutcome.Conflict,(await billing.IssueAsync(scope,issue with {PreviewFingerprint=new string('0',64)},ct)).Outcome);
            Assert.Equal(BillingOutcome.NotFound,(await billing.IssueAsync(scope with {OutletId=other},issue,ct)).Outcome);
            Assert.Equal(BillingOutcome.Forbidden,(await billing.IssueAsync(scope with {ActorId=Guid.NewGuid()},issue,ct)).Outcome);
            // Force failure at the last write, after sequence, header, lines and tax inserts.
            await Sql("CREATE FUNCTION public.billing_fixture_fail_event() RETURNS trigger LANGUAGE plpgsql AS $billing$ BEGIN IF NEW.outlet_id::text = TG_ARGV[0] THEN RAISE EXCEPTION 'forced billing audit failure'; END IF; RETURN NEW; END; $billing$");
            try
            {
                await Sql("CREATE TRIGGER billing_fixture_fail_event BEFORE INSERT ON public.restaurant_bill_events FOR EACH ROW EXECUTE FUNCTION public.billing_fixture_fail_event('"+outlet.ToString("D")+"')");
                Assert.Equal(BillingOutcome.Unavailable,(await billing.IssueAsync(scope,issue,ct)).Outcome);
                Assert.Equal(0L,await Count("restaurant_bills"));
                Assert.Equal(0L,await Count("restaurant_bill_lines"));
                foreach(var name in new[]{"restaurant_bill_tax_components","restaurant_bill_events","restaurant_bill_sequences"})
                    Assert.Equal(0L,(long)(await Sql("SELECT count(*) FROM public."+name+" WHERE outlet_id=@o",("o",outlet)))!);
            }
            finally
            {
                await Sql("DROP TRIGGER IF EXISTS billing_fixture_fail_event ON public.restaurant_bill_events");
                await Sql("DROP FUNCTION IF EXISTS public.billing_fixture_fail_event()");
            }
            var issued=await Task.WhenAll(billing.IssueAsync(scope,issue,ct),billing.IssueAsync(scope,issue,ct));
            Assert.Single(issued.Where(x=>x.Outcome==BillingOutcome.Created));
            Assert.Single(issued.Where(x=>x.Outcome==BillingOutcome.Success));
            Assert.Equal(issued[0].Data!.Id,issued[1].Data!.Id);
            Assert.Equal("TEST/000000001",issued[0].Data!.BillNumber);
            Assert.Equal(1L,await Count("restaurant_bills"));
            Assert.Equal(2L,await Count("restaurant_bill_lines"));
            Assert.Equal(4L,(long)(await Sql("SELECT count(*) FROM public.restaurant_bill_tax_components WHERE outlet_id=@o",("o",outlet)))!);
            Assert.Equal(1L,(long)(await Sql("SELECT count(*) FROM public.restaurant_bill_events WHERE outlet_id=@o",("o",outlet)))!);
            Assert.Equal(2L,(long)(await Sql("SELECT next_number FROM public.restaurant_bill_sequences WHERE outlet_id=@o",("o",outlet)))!);
            Assert.Equal(BillingOutcome.Conflict,(await billing.IssueAsync(scope,issue with {OperationId=Guid.NewGuid()},ct)).Outcome);
            Assert.Equal(BillingOutcome.Conflict,(await billing.IssueAsync(scope,issue with {PreviewFingerprint=new string('0',64)},ct)).Outcome);
            var billId=issued[0].Data!.Id;
            Assert.Equal(billId,Assert.IsType<IssuedBill>((await billing.ByOrderAsync(scope,order,ct)).Data).Id);
            Assert.Equal(BillingOutcome.NotFound,(await billing.ByOrderAsync(scope with {OutletId=other},order,ct)).Outcome);
            Assert.Equal(BillingOutcome.NotFound,(await billing.ByOrderAsync(new(foreignTenant,foreignOutlet,foreignActor),order,ct)).Outcome);
            Assert.Equal(BillingOutcome.Forbidden,(await billing.ByOrderAsync(scope with {ActorId=Guid.NewGuid()},order,ct)).Outcome);
            // Historical reads must not depend on current tax/receipt configuration.
            config[prefix+"Approved"]="false";
            var detail=Assert.IsType<IssuedBill>((await billing.DetailAsync(scope,billId,ct)).Data);
            Assert.Equal(issued[0].Data!.Totals,detail.Totals);
            Assert.Equal(issued[0].Data!.BillNumber,detail.BillNumber);
            Assert.Equal(2,detail.Lines.Count);
            var history=Assert.IsType<BillAuditPage>((await billing.EventsAsync(scope,billId,0,1,ct)).Data);
            Assert.False(history.HasMore);
            var evt=Assert.Single(history.Events);
            Assert.Equal(0L,evt.Version);
            Assert.Equal("issued",evt.EventType);
            Assert.Equal(actor,evt.ActorId);
            Assert.Empty(Assert.IsType<BillAuditPage>((await billing.EventsAsync(scope,billId,1,1,ct)).Data).Events);
            Assert.Equal(BillingOutcome.Invalid,(await billing.EventsAsync(scope,billId,-1,50,ct)).Outcome);
            Assert.Equal(BillingOutcome.Invalid,(await billing.EventsAsync(scope,billId,0,101,ct)).Outcome);
            Assert.Equal(BillingOutcome.NotFound,(await billing.DetailAsync(scope with {OutletId=other},billId,ct)).Outcome);
            Assert.Equal(BillingOutcome.NotFound,(await billing.EventsAsync(scope with {OutletId=other},billId,0,50,ct)).Outcome);
            Assert.Equal(BillingOutcome.Forbidden,(await billing.DetailAsync(scope with {ActorId=Guid.NewGuid()},billId,ct)).Outcome);
            Assert.Equal(BillingOutcome.Forbidden,(await billing.EventsAsync(scope with {ActorId=Guid.NewGuid()},billId,0,50,ct)).Outcome);
            Assert.Equal(BillingOutcome.NotFound,(await billing.DetailAsync(scope,Guid.NewGuid(),ct)).Outcome);
            Assert.Equal(BillingOutcome.NotFound,(await billing.EventsAsync(scope,Guid.NewGuid(),0,50,ct)).Outcome);
            // A real owner in a different tenant must not discover the populated bill.
            var foreignScope=new BillingScope(foreignTenant,foreignOutlet,foreignActor);
            Assert.Equal(BillingOutcome.NotFound,(await billing.DetailAsync(foreignScope,billId,ct)).Outcome);
            Assert.Equal(BillingOutcome.NotFound,(await billing.EventsAsync(foreignScope,billId,0,50,ct)).Outcome);
            Assert.Equal(BillingOutcome.NotFound,(await billing.IssueAsync(foreignScope,issue,ct)).Outcome);
            Assert.Equal(BillingOutcome.Forbidden,(await billing.DetailAsync(scope with {ActorId=foreignActor},billId,ct)).Outcome);
            Assert.Equal(BillingOutcome.Forbidden,(await billing.IssueAsync(scope with {ActorId=foreignActor},issue,ct)).Outcome);
            config[prefix+"Approved"]="true";
            // WTR-2.7.4e: verify incremental dispatch with mixed ticket states
            // and physical table changes, using the existing billable rounds.
            var incrementalTickets=new List<KotTicket>();
            var incrementalOrders=new List<Guid>();
            var incrementalDispatches=new List<Guid>();
            var incrementalTarget=(Guid)(await Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(@o,@a,'Incremental merge',4) RETURNING id",("o",outlet),("a",area)))!;
            var incrementalMove=(Guid)(await Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(@o,@a,'Incremental transfer',4) RETURNING id",("o",outlet),("a",area)))!;
            async Task<string> KitchenRoundSnapshot(Guid id)=>Assert.IsType<string>(await Sql("""
                SELECT jsonb_build_object(
                  'tickets',(SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.restaurant_kot_tickets t WHERE t.order_id=@id),
                  'lines',(SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM public.restaurant_kot_lines l WHERE l.order_id=@id),
                  'events',(SELECT jsonb_agg(to_jsonb(e) ORDER BY e.ticket_id,e.version) FROM public.restaurant_kot_events e WHERE e.order_id=@id)
                )::text
                """,("id",id)));
            var originalServedSnapshot=await KitchenRoundSnapshot(order);
            async Task VerifyIncremental(decimal expected,long count){
                var aggregate=await TransferSummary();
                Assert.Equal(expected,aggregate.ConfirmedSubtotal);Assert.Equal(count,aggregate.ConfirmedCount);
                Assert.Equal(0m,aggregate.DraftSubtotal);
                Assert.Equal(originalServedSnapshot,await KitchenRoundSnapshot(order));
                Assert.Equal(originalCustomer,await dining.ReadSessionCustomerAsync(tenant,outlet,actor,session,ct));
                var list=Assert.IsType<OrderPage>((await orders.ListAsync(tenant,outlet,actor,session,0,50,ct)).Data);
                Assert.Equal(count,(long)list.Orders.Count);
                var stored=0m;
                foreach(var h in list.Orders){
                    var d=Assert.IsType<OrderDetails>((await orders.DetailsAsync(tenant,outlet,actor,h.Id,ct)).Data);
                    Assert.Equal(h,d.Order);stored+=d.Subtotal;
                }
                Assert.Equal(expected,stored);
                Assert.Equal(2L+incrementalTickets.Count,await Sql("""
                    SELECT count(*) FROM public.restaurant_kot_tickets k
                    JOIN public.restaurant_orders o ON o.id=k.order_id
                    WHERE o.session_id=@s AND o.tenant_id=@t AND o.outlet_id=@o
                    """,("s",session),("t",tenant),("o",outlet)));
            }
            async Task<BillIssueRequest> PrepareAnother()
            {
                var id=Guid.NewGuid();
                Assert.Equal(201,(await orders.CreateAsync(tenant,outlet,actor,session,id,ct)).StatusCode);
                Assert.Equal(200,(await orders.ChangeItemAsync(tenant,outlet,actor,id,Guid.NewGuid(),menuA,0,1,null,OrderItemAction.Add,ct)).StatusCode);
                Assert.Equal(200,(await orders.ConfirmAsync(tenant,outlet,actor,id,1,ct)).StatusCode);
                var olderSnapshots=new Dictionary<Guid,string>();
                foreach(var previous in incrementalOrders)olderSnapshots.Add(previous,await KitchenRoundSnapshot(previous));
                var operation=Guid.NewGuid();
                // Race the second round's dispatch against merge on the same session.
                var dispatchFirst=kot.DispatchAsync(tenant,outlet,actor,id,operation,2,ct);
                var dispatchSecond=kot.DispatchAsync(tenant,outlet,actor,id,operation,2,ct);
                if(incrementalOrders.Count==1){
                    var mergeRaceSource=await JourneyTable(table);
                    var mergeDuringDispatch=dining.MergeAsync(tenant,outlet,actor,table,incrementalTarget,mergeRaceSource.Version,0,ct);
                    await Task.WhenAll(dispatchFirst,dispatchSecond,mergeDuringDispatch);
                    Assert.Equal(204,(await mergeDuringDispatch).StatusCode);
                }
                var dispatchRace=await Task.WhenAll(dispatchFirst,dispatchSecond);
                Assert.Equal(new[]{200,201},dispatchRace.Select(x=>x.StatusCode).OrderBy(x=>x).ToArray());
                var ticket=Assert.Single(dispatchRace[0].Tickets!);
                Assert.Equal(ticket,Assert.Single(dispatchRace[1].Tickets!));
                Assert.DoesNotContain(ticket.Id,originalTickets.Select(x=>x.Id));
                Assert.DoesNotContain(ticket.Id,incrementalTickets.Select(x=>x.Id));
                Assert.Equal(409,(await kot.DispatchAsync(tenant,outlet,actor,id,Guid.NewGuid(),2,ct)).StatusCode);
                Assert.Equal(1L,await Sql("SELECT count(*) FROM public.restaurant_kot_lines WHERE order_id=@id",("id",id)));
                foreach(var previous in olderSnapshots)Assert.Equal(previous.Value,await KitchenRoundSnapshot(previous.Key));
                incrementalOrders.Add(id);incrementalTickets.Add(ticket);incrementalDispatches.Add(operation);
                await VerifyIncremental(300m+100m*incrementalOrders.Count,1+incrementalOrders.Count);
                // Move/merge/release while the newest ticket is preparing or ready.
                Assert.Equal(200,(await kot.TransitionAsync(tenant,outlet,actor,ticket.Id,0,"start",ct)).StatusCode);
                var preparingSnapshot=await KitchenRoundSnapshot(id);
                if(incrementalOrders.Count==1){
                    var source=(await dining.ReadAsync(tenant,outlet,actor,ct)).Single(x=>x.TableId==table);
                    Assert.Equal(204,(await dining.TransferAsync(tenant,outlet,actor,table,incrementalMove,source.Version,0,ct)).StatusCode);
                    table=incrementalMove;
                }else if(incrementalOrders.Count==2){
                    // Merge already raced with dispatch above.
                    var members=(await dining.ReadAsync(tenant,outlet,actor,ct)).Where(x=>x.SessionId==session).ToArray();
                    Assert.Equal(2,members.Length);
                    var duplicates=await orders.SessionSummariesAsync(tenant,outlet,actor,members.Select(x=>x.SessionId!.Value).ToArray(),ct);
                    Assert.Equal(await TransferSummary(),Assert.Single(Assert.IsAssignableFrom<IEnumerable<SessionOrderSummary>>(duplicates.Data)));
                }else{
                    var member=(await dining.ReadAsync(tenant,outlet,actor,ct)).Single(x=>x.TableId==incrementalTarget);
                    Assert.Equal(204,(await dining.ReleaseAsync(tenant,outlet,actor,incrementalTarget,member.Version,ct)).StatusCode);
                }
                Assert.Equal(preparingSnapshot,await KitchenRoundSnapshot(id));
                foreach(var previous in olderSnapshots)Assert.Equal(previous.Value,await KitchenRoundSnapshot(previous.Key));
                await VerifyIncremental(300m+100m*incrementalOrders.Count,1+incrementalOrders.Count);
                Assert.Equal(200,(await kot.TransitionAsync(tenant,outlet,actor,ticket.Id,1,"ready",ct)).StatusCode);
                Assert.Equal(200,(await kot.TransitionAsync(tenant,outlet,actor,ticket.Id,2,"serve",ct)).StatusCode);
                Assert.Equal("served",Assert.Single(Assert.IsType<KotTicket[]>((await kot.OrderTicketsAsync(tenant,outlet,actor,id,ct)).Data)).Status);
                foreach(var previous in olderSnapshots)Assert.Equal(previous.Value,await KitchenRoundSnapshot(previous.Key));
                var req=new BillPreviewRequest(id,2,Array.Empty<RequestedItemDiscount>(),null);
                var p=Assert.IsType<BillPreview>((await billing.PreviewAsync(scope,req,ct)).Data);
                return new BillIssueRequest(req,Guid.NewGuid(),p.PreviewFingerprint);
            }
            var nextA=await PrepareAnother();
            var nextB=await PrepareAnother();
            var cashierIssue=await PrepareAnother();
            await VerifyIncremental(600m,4);
            // A draft and its cancellation affect only the draft subtotal;
            // use the separate closed journey's cancelled records for history coverage.
            var subtotalProbe=Guid.NewGuid();
            Assert.Equal(201,(await orders.CreateAsync(tenant,outlet,actor,session,subtotalProbe,ct)).StatusCode);
            Assert.Equal(200,(await orders.ChangeItemAsync(tenant,outlet,actor,subtotalProbe,Guid.NewGuid(),menuB,0,2,null,OrderItemAction.Add,ct)).StatusCode);
            var mixedSubtotal=await TransferSummary();
            Assert.Equal(600m,mixedSubtotal.ConfirmedSubtotal);Assert.Equal(200m,mixedSubtotal.DraftSubtotal);
            Assert.Equal(1L,mixedSubtotal.DraftCount);Assert.Equal(4L,mixedSubtotal.ConfirmedCount);
            Assert.Equal(409,(await kot.DispatchAsync(tenant,outlet,actor,subtotalProbe,Guid.NewGuid(),1,ct)).StatusCode);
            Assert.Empty(Assert.IsType<KotTicket[]>((await kot.OrderTicketsAsync(tenant,outlet,actor,subtotalProbe,ct)).Data));
            Assert.Equal(200,(await orders.CancelAsync(tenant,outlet,actor,subtotalProbe,1,"Subtotal regression",ct)).StatusCode);
            var cancelledProbe=await TransferSummary();
            Assert.Equal(600m,cancelledProbe.ConfirmedSubtotal);Assert.Equal(0m,cancelledProbe.DraftSubtotal);
            Assert.Equal(1L,cancelledProbe.CancelledCount);Assert.Equal(4L,cancelledProbe.ConfirmedCount);
            Assert.Equal(originalServedSnapshot,await KitchenRoundSnapshot(order));

            // Confirmed additional rounds on the original visit after transfer,
            // merge and release are independently billable and retain original identity.
            var multiRoundSummary=await TransferSummary();
            Assert.Equal(4L,multiRoundSummary.ConfirmedCount);
            Assert.Equal(600m,multiRoundSummary.ConfirmedSubtotal);
            Assert.Equal(originalCustomer,await dining.ReadSessionCustomerAsync(tenant,outlet,actor,session,ct));
            var multiRoundOrders=Assert.IsType<OrderPage>((await orders.ListAsync(tenant,outlet,actor,session,0,50,ct)).Data);
            Assert.Equal(5,multiRoundOrders.Orders.Count);
            Assert.Single(multiRoundOrders.Orders.Where(x=>x.Status=="cancelled"));
            Assert.Contains(originalOrder.Order,multiRoundOrders.Orders);
            Assert.Equal(originalTickets.Select(x=>x.Id).ToArray(),Assert.IsType<KotTicket[]>((await kot.OrderTicketsAsync(tenant,outlet,actor,order,ct)).Data).OrderBy(x=>x.Id).Select(x=>x.Id).ToArray());
            Assert.Equal(BillingOutcome.Conflict,(await billing.IssueAsync(scope,nextA with {OperationId=issue.OperationId},ct)).Outcome);
            // Revoke a dedicated owner after preview; even an exact replay must reauthorize.
            var revokedActor=Guid.NewGuid();
            var revokedScope=scope with {ActorId=revokedActor};
            await Sql("INSERT INTO auth.users(id,email) VALUES(@a,@email)",("a",revokedActor),("email",revokedActor+"@example.invalid"));
            try{
                await Sql("INSERT INTO public.tenant_members(tenant_id,user_id,role) VALUES(@t,@a,'owner')",("t",tenant),("a",revokedActor));
                Assert.Equal(BillingOutcome.Success,(await billing.PreviewAsync(revokedScope,nextA.Preview,ct)).Outcome);
                Assert.Equal(BillingOutcome.Success,(await billing.DetailAsync(revokedScope,billId,ct)).Outcome);
                await Sql("UPDATE public.tenant_members SET is_active=false WHERE tenant_id=@t AND user_id=@a",("t",tenant),("a",revokedActor));
                Assert.Equal(BillingOutcome.Forbidden,(await billing.PreviewAsync(revokedScope,nextA.Preview,ct)).Outcome);
                Assert.Equal(BillingOutcome.Forbidden,(await billing.IssueAsync(revokedScope,nextA,ct)).Outcome);
                Assert.Equal(BillingOutcome.Forbidden,(await billing.IssueAsync(revokedScope,issue,ct)).Outcome);
                Assert.Equal(BillingOutcome.Forbidden,(await billing.DetailAsync(revokedScope,billId,ct)).Outcome);
                Assert.Equal(BillingOutcome.Forbidden,(await billing.EventsAsync(revokedScope,billId,0,50,ct)).Outcome);
                Assert.Equal(1L,(long)(await Sql("SELECT count(*) FROM public.restaurant_bills WHERE outlet_id=@o",("o",outlet)))!);
                Assert.Equal(2L,(long)(await Sql("SELECT next_number FROM public.restaurant_bill_sequences WHERE outlet_id=@o",("o",outlet)))!);
            }finally{
                await Sql("DELETE FROM public.tenant_members WHERE tenant_id=@t AND user_id=@a",("t",tenant),("a",revokedActor));
                await Sql("DELETE FROM auth.users WHERE id=@a",("a",revokedActor));
            }
            // Exercise real custom grants, deny precedence, expiry and assignment checks.
            var member=Guid.NewGuid();var roleId=Guid.NewGuid();
            var cashierScope=scope with {ActorId=cashier};
            var roleKey="cashier_"+roleId.ToString("N");
            await Sql("INSERT INTO auth.users(id,email) VALUES(@a,@email)",("a",cashier),("email",cashier+"@example.invalid"));
            try{
                await Sql("INSERT INTO public.tenant_roles(id,tenant_id,role_key,label,permission_keys) VALUES(@id,@t,@key,'Cashier fixture',ARRAY['billing:read','billing:checkout','payments:collect','orders:update'])",("id",roleId),("t",tenant),("key",roleKey));
                await Sql("INSERT INTO public.tenant_members(id,tenant_id,user_id,role) VALUES(@m,@t,@a,@key)",("m",member),("t",tenant),("a",cashier),("key",roleKey));
                await Sql("INSERT INTO public.staff_outlet_assignments(tenant_id,member_id,outlet_id) VALUES(@t,@m,@o)",("t",tenant),("m",member),("o",outlet));
                Assert.Equal(BillingOutcome.Success,(await billing.PreviewAsync(cashierScope,nextA.Preview,ct)).Outcome);
                Assert.Equal(BillingOutcome.Success,(await billing.DetailAsync(cashierScope,billId,ct)).Outcome);
                Assert.Equal(BillingOutcome.Success,(await billing.ReceiptAsync(cashierScope,billId,ct)).Outcome);
                Assert.Equal(BillingOutcome.Forbidden,(await billing.DetailAsync(cashierScope with {OutletId=other},billId,ct)).Outcome);
                Assert.Equal(BillingOutcome.Forbidden,(await billing.DetailAsync(cashierScope with {TenantId=foreignTenant,OutletId=foreignOutlet},billId,ct)).Outcome);
                Assert.Equal(false,await Sql("SELECT 'tenant:manage'=ANY(hospitality_private.effective_permissions(@m))",("m",member)));
                await Sql("INSERT INTO public.tenant_permission_overrides(member_id,permission_key,allowed) VALUES(@m,'billing:checkout',false),(@m,'payments:collect',false)",("m",member));
                Assert.Equal(BillingOutcome.Forbidden,(await billing.PreviewAsync(cashierScope,nextA.Preview,ct)).Outcome);
                Assert.Equal(BillingOutcome.Forbidden,(await billing.IssueAsync(cashierScope,nextA,ct)).Outcome);
                var deniedPayment=new RecordPaymentRequest(billId,Guid.NewGuid(),0,PaymentMethod.Cash,detail.Totals.TotalMinor,detail.Totals.TotalMinor);
                Assert.Equal(BillingOutcome.Forbidden,(await billing.RecordAsync(cashierScope,deniedPayment,ct)).Outcome);
                Assert.Equal(BillingOutcome.Forbidden,(await billing.CompleteAsync(cashierScope,order,3,ct)).Outcome);
                Assert.Equal(BillingOutcome.Success,(await billing.LedgerAsync(cashierScope,billId,ct)).Outcome);
                await Sql("DELETE FROM public.tenant_permission_overrides WHERE member_id=@m",("m",member));
                await Sql("UPDATE public.tenant_roles SET permission_keys=ARRAY['billing:read'] WHERE id=@id",("id",roleId));
                await Sql("INSERT INTO public.tenant_permission_overrides(member_id,permission_key,allowed,expires_at) VALUES(@m,'billing:checkout',true,statement_timestamp()-interval '1 minute'),(@m,'payments:collect',true,statement_timestamp()-interval '1 minute')",("m",member));
                Assert.Equal(BillingOutcome.Forbidden,(await billing.PreviewAsync(cashierScope,nextA.Preview,ct)).Outcome);
                Assert.Equal(BillingOutcome.Forbidden,(await billing.RecordAsync(cashierScope,deniedPayment,ct)).Outcome);
                // Restore explicit grants, then exercise successful writes with no tenant:manage.
                await Sql("DELETE FROM public.tenant_permission_overrides WHERE member_id=@m",("m",member));
                await Sql("UPDATE public.tenant_roles SET permission_keys=ARRAY['billing:read','billing:checkout','payments:collect','orders:update'] WHERE id=@id",("id",roleId));
                var cashierPreview=Assert.IsType<BillPreview>((await billing.PreviewAsync(cashierScope,cashierIssue.Preview,ct)).Data);
                var ownIssue=cashierIssue with {PreviewFingerprint=cashierPreview.PreviewFingerprint};
                var issuedByCashier=await billing.IssueAsync(cashierScope,ownIssue,ct);
                Assert.Equal(BillingOutcome.Created,issuedByCashier.Outcome);
                var cashierBill=Assert.IsType<IssuedBill>(issuedByCashier.Data);
                Assert.Equal(cashier,cashierBill.IssuedBy);
                var ownPayment=new RecordPaymentRequest(cashierBill.Id,Guid.NewGuid(),0,PaymentMethod.Cash,cashierBill.Totals.TotalMinor,cashierBill.Totals.TotalMinor);
                var collected=await billing.RecordAsync(cashierScope,ownPayment,ct);
                Assert.Equal(BillingOutcome.Created,collected.Outcome);
                Assert.Equal(cashier,collected.Data!.RecordedBy);
                Assert.Equal(BillingOutcome.Success,(await billing.RecordAsync(cashierScope,ownPayment,ct)).Outcome);
                Assert.Equal(BillingOutcome.Success,(await billing.CompleteAsync(cashierScope,Assert.IsType<Guid>(cashierBill.OrderId),Assert.IsType<long>(cashierBill.OrderVersion),ct)).Outcome);
                await Sql("INSERT INTO public.tenant_permission_overrides(member_id,permission_key,allowed) VALUES(@m,'payments:collect',false),(@m,'billing:checkout',false)",("m",member));
                Assert.Equal(BillingOutcome.Forbidden,(await billing.RecordAsync(cashierScope,ownPayment,ct)).Outcome);
                Assert.Equal(BillingOutcome.Forbidden,(await billing.IssueAsync(cashierScope,ownIssue,ct)).Outcome);
                Assert.Equal(BillingOutcome.Forbidden,(await billing.CompleteAsync(cashierScope,Assert.IsType<Guid>(cashierBill.OrderId),Assert.IsType<long>(cashierBill.OrderVersion),ct)).Outcome);
                Assert.Single(Assert.IsType<BillPaymentLedger>((await billing.LedgerAsync(cashierScope,cashierBill.Id,ct)).Data).Payments);
                await Sql("DELETE FROM public.staff_outlet_assignments WHERE member_id=@m",("m",member));
                Assert.Equal(BillingOutcome.Forbidden,(await billing.DetailAsync(cashierScope,billId,ct)).Outcome);
            }finally{
                await Sql("DELETE FROM public.tenant_members WHERE id=@m",("m",member));
                await Sql("DELETE FROM public.tenant_roles WHERE id=@id",("id",roleId));
                // Keep the actor until financial audit rows have been removed by outer cleanup.
            }
            var parallel=await Task.WhenAll(billing.IssueAsync(scope,nextA,ct),billing.IssueAsync(scope,nextB,ct));
            Assert.All(parallel,r=>Assert.Equal(BillingOutcome.Created,r.Outcome));
            Assert.Equal(new[]{"TEST/000000003","TEST/000000004"},parallel.Select(r=>r.Data!.BillNumber).OrderBy(n=>n).ToArray());
            Assert.Equal(5L,(long)(await Sql("SELECT next_number FROM public.restaurant_bill_sequences WHERE outlet_id=@o",("o",outlet)))!);
            Assert.Equal(4L,(long)(await Sql("SELECT count(*) FROM public.restaurant_bills WHERE outlet_id=@o",("o",outlet)))!);
            Assert.Equal(5L,(long)(await Sql("SELECT count(*) FROM public.restaurant_bill_events WHERE outlet_id=@o",("o",outlet)))!);
            Assert.Equal(BillingOutcome.Conflict,(await billing.CompleteAsync(scope,order,3,ct)).Outcome);
            var payment=new RecordPaymentRequest(billId,Guid.NewGuid(),0,PaymentMethod.Cash,detail.Totals.TotalMinor,detail.Totals.TotalMinor+500);
            var emptyLedger=Assert.IsType<BillPaymentLedger>((await billing.LedgerAsync(scope,billId,ct)).Data);
            Assert.Empty(emptyLedger.Payments);
            Assert.Equal(detail.Totals.TotalMinor,emptyLedger.RemainingMinor);
            Assert.Equal(BillingOutcome.NotFound,(await billing.RecordAsync(scope with {OutletId=other},payment,ct)).Outcome);
            Assert.Equal(BillingOutcome.NotFound,(await billing.RecordAsync(foreignScope,payment,ct)).Outcome);
            Assert.Equal(BillingOutcome.Forbidden,(await billing.RecordAsync(scope with {ActorId=foreignActor},payment,ct)).Outcome);
            Assert.Equal(BillingOutcome.Conflict,(await billing.RecordAsync(scope,payment with {ExpectedVersion=1},ct)).Outcome);
            Assert.Equal(BillingOutcome.Invalid,(await billing.RecordAsync(scope,payment with {AmountMinor=payment.AmountMinor+1},ct)).Outcome);
            Assert.Equal(BillingOutcome.Invalid,(await billing.RecordAsync(scope,payment with {CashTenderedMinor=1},ct)).Outcome);
            // Inject failure after bill update and audit insert. All writes must roll back.
            await Sql("CREATE FUNCTION public.payment_fixture_fail() RETURNS trigger LANGUAGE plpgsql AS $payment$ BEGIN IF NEW.outlet_id::text = TG_ARGV[0] THEN RAISE EXCEPTION 'forced payment failure'; END IF; RETURN NEW; END; $payment$");
            try{
                await Sql("CREATE TRIGGER payment_fixture_fail BEFORE INSERT ON public.restaurant_bill_payments FOR EACH ROW EXECUTE FUNCTION public.payment_fixture_fail('"+outlet.ToString("D")+"')");
                Assert.Equal(BillingOutcome.Unavailable,(await billing.RecordAsync(scope,payment,ct)).Outcome);
                Assert.Empty(Assert.IsType<BillPaymentLedger>((await billing.LedgerAsync(scope,billId,ct)).Data).Payments);
                Assert.Equal("issued",Assert.IsType<IssuedBill>((await billing.DetailAsync(scope,billId,ct)).Data).Status);
                Assert.Equal(1L,(long)(await Sql("SELECT count(*) FROM public.restaurant_bill_events WHERE bill_id=@b",("b",billId)))!);
            }finally{
                await Sql("DROP TRIGGER IF EXISTS payment_fixture_fail ON public.restaurant_bill_payments");
                await Sql("DROP FUNCTION IF EXISTS public.payment_fixture_fail()");
            }
            var paid=await Task.WhenAll(billing.RecordAsync(scope,payment,ct),billing.RecordAsync(scope,payment,ct));
            Assert.Single(paid.Where(x=>x.Outcome==BillingOutcome.Created));
            Assert.Single(paid.Where(x=>x.Outcome==BillingOutcome.Success));
            Assert.Equal(paid[0].Data,paid[1].Data);
            Assert.Equal(500L,paid[0].Data!.ChangeMinor);
            Assert.Equal(0L,paid[0].Data!.RemainingMinor);
            Assert.Equal(1L,paid[0].Data!.ResultingBillVersion);
            Assert.Equal(BillingOutcome.Conflict,(await billing.RecordAsync(scope,payment with {OperationId=Guid.NewGuid()},ct)).Outcome);
            Assert.Equal(BillingOutcome.Conflict,(await billing.RecordAsync(scope,payment with {CashTenderedMinor=payment.CashTenderedMinor+1},ct)).Outcome);
            var ledger=Assert.IsType<BillPaymentLedger>((await billing.LedgerAsync(scope,billId,ct)).Data);
            Assert.Equal("paid",ledger.Status);
            Assert.Equal(ledger.TotalMinor,ledger.PaidMinor);
            Assert.Equal(0L,ledger.RemainingMinor);
            Assert.Single(ledger.Payments);
            Assert.Equal(BillingOutcome.NotFound,(await billing.LedgerAsync(foreignScope,billId,ct)).Outcome);
            Assert.Equal(BillingOutcome.NotFound,(await billing.LedgerAsync(scope with {OutletId=other},billId,ct)).Outcome);
            Assert.Equal(BillingOutcome.Forbidden,(await billing.LedgerAsync(scope with {ActorId=foreignActor},billId,ct)).Outcome);
            Assert.Equal(2L,(long)(await Sql("SELECT count(*) FROM public.restaurant_bill_events WHERE bill_id=@b",("b",billId)))!);
            var receipt=Assert.IsType<BillReceipt>((await billing.ReceiptAsync(scope,billId,ct)).Data);
            Assert.Equal("paid",receipt.Bill.Status);
            Assert.Equal(detail.BillNumber,receipt.Bill.BillNumber);
            Assert.Equal(detail.Totals,receipt.Bill.Totals);
            Assert.Equal(0L,receipt.RemainingMinor);
            Assert.Equal(receipt.Bill.Totals.TotalMinor,receipt.PaidMinor);
            Assert.Contains(receipt.PaperWidth,new[]{58,80});
            Assert.Equal(BillingOutcome.NotFound,(await billing.ReceiptAsync(foreignScope,billId,ct)).Outcome);
            Assert.Equal(BillingOutcome.NotFound,(await billing.ReceiptAsync(scope with {OutletId=other},billId,ct)).Outcome);
            Assert.Equal(BillingOutcome.Forbidden,(await billing.ReceiptAsync(scope with {ActorId=foreignActor},billId,ct)).Outcome);
            var unchanged=Assert.IsType<OrderDetails>((await orders.DetailsAsync(tenant,outlet,actor,order,ct)).Data);
            Assert.Equal("confirmed",unchanged.Order.Status);
            Assert.Equal(3L,unchanged.Order.Version);
            var beforeClose=(await dining.ReadAsync(tenant,outlet,actor,ct)).Single(x=>x.TableId==table);
            Assert.Equal(409,(await dining.ChangeAsync(tenant,outlet,actor,table,LiveTableAction.Close,beforeClose.Version,null,ct)).StatusCode);
            Assert.Equal(BillingOutcome.NotFound,(await billing.CompleteAsync(foreignScope,order,3,ct)).Outcome);
            Assert.Equal(BillingOutcome.NotFound,(await billing.CompleteAsync(scope with {OutletId=other},order,3,ct)).Outcome);
            Assert.Equal(BillingOutcome.Forbidden,(await billing.CompleteAsync(scope with {ActorId=foreignActor},order,3,ct)).Outcome);
            Assert.Equal(BillingOutcome.Conflict,(await billing.CompleteAsync(scope,order,2,ct)).Outcome);
            var completions=await Task.WhenAll(billing.CompleteAsync(scope,order,3,ct),billing.CompleteAsync(scope,order,3,ct));
            Assert.All(completions,x=>Assert.Equal(BillingOutcome.Success,x.Outcome));
            Assert.Equal(completions[0].Data,completions[1].Data);
            Assert.Equal(4L,completions[0].Data!.OrderVersion);
            Assert.Equal(1L,(long)(await Sql("SELECT count(*) FROM public.restaurant_order_events WHERE order_id=@id AND event_type='completed'",("id",order)))!);
            var occupied=(await dining.ReadAsync(tenant,outlet,actor,ct)).Single(x=>x.TableId==table);
            Assert.Equal("occupied",occupied.Status);
            Assert.Equal(409,(await dining.ChangeAsync(tenant,outlet,actor,table,LiveTableAction.Close,occupied.Version,null,ct)).StatusCode);
            foreach(var issuedOther in parallel){
                var b=issuedOther.Data!;
                var tender=new RecordPaymentRequest(b.Id,Guid.NewGuid(),0,PaymentMethod.Upi,b.Totals.TotalMinor,null);
                var race=await Task.WhenAll(billing.RecordAsync(scope,tender,ct),billing.RecordAsync(scope,tender with {OperationId=Guid.NewGuid()},ct));
                Assert.Single(race.Where(x=>x.Outcome==BillingOutcome.Created));
                Assert.Single(race.Where(x=>x.Outcome==BillingOutcome.Conflict));
                var verified=Assert.IsType<BillPaymentLedger>((await billing.LedgerAsync(scope,b.Id,ct)).Data);
                Assert.Single(verified.Payments);
                Assert.Equal(b.Totals.TotalMinor,verified.PaidMinor);
                Assert.Equal(BillingOutcome.Success,(await billing.CompleteAsync(scope,Assert.IsType<Guid>(b.OrderId),Assert.IsType<long>(b.OrderVersion),ct)).Outcome);
            }
            Assert.Equal(204,(await dining.ChangeAsync(tenant,outlet,actor,table,LiveTableAction.Close,occupied.Version,null,ct)).StatusCode);
            var cleaning=(await dining.ReadAsync(tenant,outlet,actor,ct)).Single(x=>x.TableId==table);
            Assert.Equal("cleaning",cleaning.Status);
            Assert.Null(cleaning.SessionId);
            var invoiceHistory=Assert.IsType<HistoricalBillPage>((await billing.HistoryAsync(scope,null,null,null,"paid",0,2,ct)).Data);
            Assert.Equal(2,invoiceHistory.Bills.Count);Assert.True(invoiceHistory.HasMore);
            Assert.All(invoiceHistory.Bills,b=>{Assert.True(b.SessionClosed);Assert.Equal("completed",b.OrderStatus);});
            var nextHistory=Assert.IsType<HistoricalBillPage>((await billing.HistoryAsync(scope,null,null,null,"paid",2,2,ct)).Data);
            Assert.Equal(2,nextHistory.Bills.Count);Assert.False(nextHistory.HasMore);
            Assert.Empty(invoiceHistory.Bills.Select(b=>b.Id).Intersect(nextHistory.Bills.Select(b=>b.Id)));
            var exact=Assert.IsType<HistoricalBillPage>((await billing.HistoryAsync(scope,detail.BillNumber,null,null,null,0,50,ct)).Data);
            Assert.Equal(billId,Assert.Single(exact.Bills).Id);
            Assert.Empty(Assert.IsType<HistoricalBillPage>((await billing.HistoryAsync(scope with {OutletId=other},null,null,null,null,0,50,ct)).Data).Bills);
            Assert.Empty(Assert.IsType<HistoricalBillPage>((await billing.HistoryAsync(foreignScope,null,null,null,null,0,50,ct)).Data).Bills);
            Assert.Equal(BillingOutcome.Forbidden,(await billing.HistoryAsync(scope with {ActorId=foreignActor},null,null,null,null,0,50,ct)).Outcome);
            Assert.Equal(BillingOutcome.Invalid,(await billing.HistoryAsync(scope,null,null,null,"invalid",0,50,ct)).Outcome);
            Assert.Equal(BillingOutcome.Invalid,(await billing.HistoryAsync(scope,null,null,null,null,0,101,ct)).Outcome);
            Assert.Empty(Assert.IsType<HistoricalBillPage>((await billing.HistoryAsync(scope,null,DateTimeOffset.UtcNow.AddDays(1),null,null,0,50,ct)).Data).Bills);
            Assert.Equal(BillingOutcome.Success,(await billing.CompleteAsync(scope,order,3,ct)).Outcome);
            Assert.Equal(BillingOutcome.Success,(await billing.ReceiptAsync(scope,billId,ct)).Outcome);
        }finally{
            await using var cleanup=db.CreateCommand();
            cleanup.CommandText="""
                DELETE FROM public.restaurant_bill_payments WHERE outlet_id=@o;
                DELETE FROM public.restaurant_bill_events WHERE outlet_id=@o;
                DELETE FROM public.restaurant_bill_tax_components WHERE outlet_id=@o;
                DELETE FROM public.restaurant_bill_lines WHERE outlet_id=@o;
                -- Disposable fixture teardown only. The whole batch runs in one implicit transaction.
                ALTER TABLE public.restaurant_bill_orders DISABLE TRIGGER immutable_bill_orders;
                DELETE FROM public.restaurant_bill_orders WHERE outlet_id=@o;
                ALTER TABLE public.restaurant_bill_orders ENABLE TRIGGER immutable_bill_orders;
                DELETE FROM public.restaurant_bills WHERE outlet_id=@o;
                DELETE FROM public.restaurant_bill_sequences WHERE outlet_id=@o;
                DELETE FROM public.restaurant_kot_events WHERE outlet_id=@o;
                DELETE FROM public.restaurant_kot_lines WHERE outlet_id=@o;
                DELETE FROM public.restaurant_kot_tickets WHERE outlet_id=@o;
                DELETE FROM public.restaurant_order_events WHERE outlet_id=@o;
                DELETE FROM public.restaurant_order_item_modifiers WHERE outlet_id=@o;
                DELETE FROM public.restaurant_order_items WHERE outlet_id=@o;
                DELETE FROM public.restaurant_orders WHERE outlet_id=@o;
                DELETE FROM public.dining_session_customers WHERE outlet_id=@o;
                DELETE FROM public.restaurant_customers WHERE (tenant_id=@t AND phone=@phone) OR tenant_id=@ft;
                DELETE FROM public.dining_session_table_assignments WHERE outlet_id=@o;
                DELETE FROM public.dining_sessions WHERE outlet_id=@o;
                DELETE FROM public.live_dining_tables WHERE outlet_id=@o;
                DELETE FROM public.menu_items WHERE id IN (@m1,@m2) AND tenant_id=@t;
                DELETE FROM public.kitchen_stations WHERE (outlet_id=@o OR id=@sharedStation) AND tenant_id=@t;
                DELETE FROM public.menu_categories WHERE id=@c AND tenant_id=@t;
                DELETE FROM public.outlets WHERE id IN (@o,@other) AND tenant_id=@t;
                DELETE FROM public.outlets WHERE id=@fo AND tenant_id=@ft;
                DELETE FROM public.tenant_members WHERE tenant_id=@ft AND user_id=@fa;
                DELETE FROM public.tenants WHERE id=@ft;
                DELETE FROM auth.users WHERE id=@fa;
                DELETE FROM auth.users WHERE id=@cashier;
                """;
            cleanup.Parameters.AddWithValue("cashier",cashier);
            cleanup.Parameters.AddWithValue("phone",customerPhone);
            cleanup.Parameters.AddWithValue("fo",foreignOutlet);cleanup.Parameters.AddWithValue("ft",foreignTenant);cleanup.Parameters.AddWithValue("fa",foreignActor);
            cleanup.Parameters.AddWithValue("other",other);cleanup.Parameters.AddWithValue("o",outlet);cleanup.Parameters.AddWithValue("t",tenant);
            cleanup.Parameters.AddWithValue("m1",menuA);cleanup.Parameters.AddWithValue("m2",menuB);cleanup.Parameters.AddWithValue("sharedStation",stationB);cleanup.Parameters.AddWithValue("c",category);
            await cleanup.ExecuteNonQueryAsync(CancellationToken.None);
        }
    }
}
