using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

public sealed class OrderDisposableFactAttribute : FactAttribute
{
    public OrderDisposableFactAttribute()
    {
        if(Environment.GetEnvironmentVariable("HOS_ORDER_TEST_DISPOSABLE")!="YES")
            Skip="Requires explicitly authorized disposable order database.";
    }
}
public sealed class OrderTransactionIntegrationTests
{
    [OrderDisposableFact]
    public async Task LifecyclePricingIsolationAndRaces()
    {
        var connection=Environment.GetEnvironmentVariable("HOS_ORDER_TEST_CONNECTION")??throw new InvalidOperationException("Set disposable connection.");
        var tenant=Guid.Parse(Environment.GetEnvironmentVariable("HOS_ORDER_TEST_TENANT")!);
        var actor=Guid.Parse(Environment.GetEnvironmentVariable("HOS_ORDER_TEST_OWNER")!);
        var config=new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?>{["ConnectionStrings:DefaultConnection"]=connection}).Build();
        var orders=new OrderRepository(config);
        var dining=new LiveDiningRepository(config);
        using var timeout=new CancellationTokenSource(TimeSpan.FromSeconds(120));
        var ct=timeout.Token;
        await using var db=new NpgsqlConnection(connection);
        await db.OpenAsync(ct);
        async Task<object?> Sql(string sql,params (string,object)[] args){
            await using var cmd=new NpgsqlCommand(sql,db);
            foreach(var (name,value) in args) cmd.Parameters.AddWithValue(name,value);
            return await cmd.ExecuteScalarAsync(ct);
        }
        var outlets=new List<Guid>();var category=Guid.NewGuid();var menu=Guid.NewGuid();
        try{
            async Task<Guid> Outlet(){
                var id=(Guid)(await Sql("INSERT INTO public.outlets(tenant_id,name) VALUES(@t,@n) RETURNING id",("t",tenant),("n","Order test "+Guid.NewGuid())))!;
                outlets.Add(id);return id;
            }
            var outlet=await Outlet();var other=await Outlet();
            var area=(Guid)(await Sql("INSERT INTO public.dining_areas(outlet_id,name) VALUES(@o,'Test') RETURNING id",("o",outlet)))!;
            async Task<Guid> Table()=> (Guid)(await Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(@o,@a,@n,4) RETURNING id",("o",outlet),("a",area),("n",Guid.NewGuid().ToString())))!;
            var table=await Table();var raceTable=await Table();
            async Task<LiveTableDto> Row(Guid id)=>(await dining.ReadAsync(tenant,outlet,actor,ct)).Single(x=>x.TableId==id);
            Task<LiveTableResult> Close(Guid id,long version)=>dining.ChangeAsync(tenant,outlet,actor,id,LiveTableAction.Close,version,null,ct);
            Assert.Equal(204,(await dining.ChangeAsync(tenant,outlet,actor,table,LiveTableAction.Open,0,2,ct)).StatusCode);
            var session=(await Row(table)).SessionId!.Value;
            await Sql("INSERT INTO public.menu_categories(id,tenant_id,name,slug) VALUES(@id,@t,'Order test',@slug)",("id",category),("t",tenant),("slug",category.ToString()));
            await Sql("INSERT INTO public.menu_items(id,tenant_id,category_id,name,base_price,dietary_type) VALUES(@id,@t,@c,'Test paneer',280,'veg')",("id",menu),("t",tenant),("c",category));
            await Sql("INSERT INTO public.outlet_menu_items(tenant_id,outlet_id,menu_item_id,price_override) VALUES(@t,@o,@m,320)",("t",tenant),("o",outlet),("m",menu));
            var order=Guid.NewGuid();var item=Guid.NewGuid();
            Task<OrderResult> Create(Guid id)=>orders.CreateAsync(tenant,outlet,actor,session,id,ct);
            Task<OrderDataResult> Confirm(long version)=>orders.ConfirmAsync(tenant,outlet,actor,order,version,ct);
            Task<OrderDataResult> Change(Guid id,long version,int quantity,OrderItemAction action)=>orders.ChangeItemAsync(tenant,outlet,actor,order,id,action==OrderItemAction.Add?menu:null,version,quantity,"Test note",action,ct);
            async Task<OrderDetails> Details()=>Assert.IsType<OrderDetails>((await orders.DetailsAsync(tenant,outlet,actor,order,ct)).Data);
            var creates=await Task.WhenAll(Create(order),Create(order));
            Assert.Equal(new[]{200,201},creates.Select(x=>x.StatusCode).OrderBy(x=>x).ToArray());
            Assert.Equal(409,(await Confirm(0)).StatusCode);
            Assert.Equal(404,(await orders.DetailsAsync(tenant,other,actor,order,ct)).StatusCode);
            await Assert.ThrowsAsync<LiveDiningAccessException>(()=>orders.DetailsAsync(tenant,outlet,Guid.NewGuid(),order,ct));
            await Assert.ThrowsAsync<LiveDiningAccessException>(()=>orders.DetailsAsync(Guid.NewGuid(),outlet,actor,order,ct));
            Assert.Empty(Assert.IsType<OrderPage>((await orders.ListAsync(tenant,other,actor,null,0,50,ct)).Data).Orders);
            Assert.Equal(409,(await Close(table,(await Row(table)).Version)).StatusCode);
            Assert.Equal(200,(await Change(item,0,2,OrderItemAction.Add)).StatusCode);
            Assert.Equal(640m,(await Details()).Subtotal);
            var edits=await Task.WhenAll(Change(item,1,3,OrderItemAction.Update),Change(item,1,4,OrderItemAction.Update));
            Assert.Equal(new[]{200,409},edits.Select(x=>x.StatusCode).OrderBy(x=>x).ToArray());
            Assert.Equal(2L,(await Details()).Order.Version);
            await Sql("UPDATE public.outlet_menu_items SET price_override=350 WHERE outlet_id=@o AND menu_item_id=@m",("o",outlet),("m",menu));
            Assert.Equal(409,(await Confirm(2)).StatusCode);
            Assert.Equal(320m,Assert.Single((await Details()).Items).UnitPrice);
            await Sql("UPDATE public.outlet_menu_items SET price_override=320,is_available=false WHERE outlet_id=@o AND menu_item_id=@m",("o",outlet),("m",menu));
            Assert.Equal(409,(await Confirm(2)).StatusCode);
            await Sql("UPDATE public.outlet_menu_items SET is_available=true WHERE outlet_id=@o AND menu_item_id=@m",("o",outlet),("m",menu));
            // Force a unique event collision after the item mutation and version update to verify rollback.
            await Sql("INSERT INTO public.restaurant_order_events(order_id,tenant_id,outlet_id,version,event_type,actor_id) VALUES(@id,@t,@o,3,'edited',@a)",("id",order),("t",tenant),("o",outlet),("a",actor));
            var before=await Details();
            Assert.Equal(409,(await Change(item,2,9,OrderItemAction.Update)).StatusCode);
            var after=await Details();
            Assert.Equal(before.Order.Version,after.Order.Version);
            Assert.Equal(before.Subtotal,after.Subtotal);
            await Sql("DELETE FROM public.restaurant_order_events WHERE order_id=@id AND version=3",("id",order));
            Assert.Equal(409,(await Confirm(1)).StatusCode);
            var confirmations=await Task.WhenAll(Confirm(2),Confirm(2));
            Assert.Equal(new[]{200,409},confirmations.Select(x=>x.StatusCode).OrderBy(x=>x).ToArray());
            Assert.Equal("confirmed",(await Details()).Order.Status);
            Assert.Equal(409,(await Change(item,3,1,OrderItemAction.Remove)).StatusCode);
            var beforeRejectedCancel=await Details();
            var beforeRejectedEvents=Assert.IsType<OrderAuditPage>((await orders.EventsAsync(tenant,outlet,actor,order,0,100,ct)).Data);
            var rejectedCancel=await orders.CancelAsync(tenant,outlet,actor,order,beforeRejectedCancel.Order.Version,"Test",ct);
            Assert.Equal(409,rejectedCancel.StatusCode);
            Assert.Contains("Confirmed order cancellation",rejectedCancel.Error!);
            var afterRejectedCancel=await Details();
            Assert.Equal(beforeRejectedCancel.Order,afterRejectedCancel.Order);
            Assert.Equal(beforeRejectedCancel.Subtotal,afterRejectedCancel.Subtotal);
            Assert.Equal(beforeRejectedCancel.Items.Select(x=>(x.Id,x.UnitPrice,x.Quantity)),afterRejectedCancel.Items.Select(x=>(x.Id,x.UnitPrice,x.Quantity)));
            var afterRejectedEvents=Assert.IsType<OrderAuditPage>((await orders.EventsAsync(tenant,outlet,actor,order,0,100,ct)).Data);
            Assert.Equal(beforeRejectedEvents.Events.ToArray(),afterRejectedEvents.Events.ToArray());
            Assert.Equal(4L,(long)(await Sql("SELECT count(*) FROM public.restaurant_order_events WHERE order_id=@id",("id",order)))!);
            Assert.Equal(409,(await Close(table,(await Row(table)).Version)).StatusCode);
            // Assignment changes must preserve the session, order and historical snapshots.
            var destination=await Table();var linked=await Table();
            var original=await Details();
            var extra=Guid.NewGuid();
            Assert.Equal(201,(await Create(extra)).StatusCode);
            async Task AssertPreserved(){
                var actual=await Details();
                Assert.Equal(original.Order,actual.Order);
                Assert.Equal(original.Subtotal,actual.Subtotal);
                Assert.Equal(item,Assert.Single(actual.Items).Id);
                Assert.Equal(320m,Assert.Single(actual.Items).UnitPrice);
                Assert.Equal(4L,(long)(await Sql("SELECT count(*) FROM public.restaurant_order_events WHERE order_id=@id",("id",order)))!);
                var summary=Assert.Single(Assert.IsAssignableFrom<IReadOnlyList<SessionOrderSummary>>((await orders.SessionSummariesAsync(tenant,outlet,actor,[session,session],ct)).Data));
                Assert.Equal(session,summary.SessionId);
                Assert.Equal(1L,summary.ConfirmedCount);
                Assert.Equal(1L,summary.DraftCount);
                Assert.Equal(original.Subtotal,summary.ConfirmedSubtotal);
                Assert.Equal(0m,summary.DraftSubtotal);
            }
            var sourceVersion=(await Row(table)).Version;
            Assert.Equal(204,(await dining.TransferAsync(tenant,outlet,actor,table,destination,sourceVersion,(await Row(destination)).Version,ct)).StatusCode);
            Assert.Equal("cleaning",(await Row(table)).Status);
            Assert.Equal(session,(await Row(destination)).SessionId);
            await AssertPreserved();
            var destinationVersion=(await Row(destination)).Version;
            Assert.Equal(204,(await dining.MergeAsync(tenant,outlet,actor,destination,linked,destinationVersion,(await Row(linked)).Version,ct)).StatusCode);
            Assert.Equal(session,(await Row(linked)).SessionId);
            Assert.Equal(409,(await dining.ReleaseAsync(tenant,outlet,actor,destination,destinationVersion,ct)).StatusCode);
            await AssertPreserved();
            Assert.Equal(204,(await dining.ReleaseAsync(tenant,outlet,actor,linked,(await Row(linked)).Version,ct)).StatusCode);
            Assert.Equal("cleaning",(await Row(linked)).Status);
            Assert.Equal(session,(await Row(destination)).SessionId);
            Assert.Equal(409,(await Close(destination,(await Row(destination)).Version)).StatusCode);
            await AssertPreserved();
            Assert.Equal(200,(await orders.CancelAsync(tenant,outlet,actor,extra,0,"Assignment test cleanup",ct)).StatusCode);
            // Restore the original table for the remainder of the existing fixture.
            Assert.Equal(204,(await dining.ChangeAsync(tenant,outlet,actor,table,LiveTableAction.Ready,(await Row(table)).Version,null,ct)).StatusCode);
            Assert.Equal(204,(await dining.TransferAsync(tenant,outlet,actor,destination,table,(await Row(destination)).Version,(await Row(table)).Version,ct)).StatusCode);
            Assert.Equal(session,(await Row(table)).SessionId);
            var variant=Guid.NewGuid();
            await Sql("INSERT INTO public.menu_item_variants(id,tenant_id,menu_item_id,name,price) VALUES(@id,@t,@m,'Large',450)",("id",variant),("t",tenant),("m",menu));
            var variantOrder=Guid.NewGuid();var variantLine=Guid.NewGuid();
            Assert.Equal(201,(await Create(variantOrder)).StatusCode);
            Task<OrderDataResult> AddVariant(Guid? v)=>orders.ChangeItemAsync(tenant,outlet,actor,variantOrder,variantLine,menu,0,2,null,OrderItemAction.Add,ct,v);
            Assert.Equal(409,(await AddVariant(null)).StatusCode);
            Assert.Equal(409,(await AddVariant(Guid.NewGuid())).StatusCode);
            Assert.Equal(400,(await AddVariant(Guid.Empty)).StatusCode);
            var added=Assert.IsType<OrderDetails>((await AddVariant(variant)).Data);
            Assert.Equal(900m,added.Subtotal);
            Assert.Equal(variant,Assert.Single(added.Items).VariantId);
            Assert.Equal("Large",Assert.Single(added.Items).VariantName);
            await Sql("UPDATE public.menu_item_variants SET price=460 WHERE id=@id",("id",variant));
            Assert.Equal(409,(await orders.ConfirmAsync(tenant,outlet,actor,variantOrder,1,ct)).StatusCode);
            await Sql("UPDATE public.menu_item_variants SET price=450,is_available=false WHERE id=@id",("id",variant));
            Assert.Equal(409,(await orders.ConfirmAsync(tenant,outlet,actor,variantOrder,1,ct)).StatusCode);
            await Sql("UPDATE public.menu_item_variants SET is_available=true WHERE id=@id",("id",variant));
            Assert.Equal(200,(await orders.ConfirmAsync(tenant,outlet,actor,variantOrder,1,ct)).StatusCode);
            // Customized draft: verify rollback, stable identity, scoped access and concurrent replacement.
            var group=Guid.NewGuid();var cheese=Guid.NewGuid();var paneer=Guid.NewGuid();
            await Sql("INSERT INTO public.modifier_groups(id,tenant_id,menu_item_id,name,min_selections,max_selections) VALUES(@id,@t,@m,'Extras',1,1)",("id",group),("t",tenant),("m",menu));
            await Sql("INSERT INTO public.modifier_options(id,tenant_id,modifier_group_id,name,price) VALUES(@a,@t,@g,'Cheese',40),(@b,@t,@g,'Paneer',60)",("a",cheese),("b",paneer),("t",tenant),("g",group));
            var custom=Guid.NewGuid();var line=Guid.NewGuid();
            Assert.Equal(201,(await Create(custom)).StatusCode);
            Task<OrderDataResult> Customize(long v,Guid[] ids,int q=2)=>orders.ChangeItemAsync(tenant,outlet,actor,custom,line,null,v,q,"Edited",OrderItemAction.Customize,ct,variant,ids);
            Task<OrderDataResult> AddCustom(Guid[] ids)=>orders.ChangeItemAsync(tenant,outlet,actor,custom,line,menu,0,2,null,OrderItemAction.Add,ct,variant,ids);
            async Task<OrderDetails> CustomDetails()=>Assert.IsType<OrderDetails>((await orders.DetailsAsync(tenant,outlet,actor,custom,ct)).Data);
            Assert.Equal(409,(await AddCustom([])).StatusCode);
            Assert.Empty((await CustomDetails()).Items);
            Assert.Equal(0L,(await CustomDetails()).Order.Version);
            Assert.Equal(400,(await AddCustom([cheese,cheese])).StatusCode);
            Assert.Equal(409,(await AddCustom([cheese,paneer])).StatusCode);
            Assert.Equal(200,(await AddCustom([cheese])).StatusCode);
            Assert.Equal(980m,(await CustomDetails()).Subtotal);
            Assert.Equal(cheese,Assert.Single(Assert.Single((await CustomDetails()).Items).Modifiers).ModifierOptionId);
            Assert.Equal(409,(await Customize(1,[Guid.NewGuid()])).StatusCode);
            Assert.Equal(980m,(await CustomDetails()).Subtotal);
            Assert.Equal(1L,(await CustomDetails()).Order.Version);
            Assert.Equal(cheese,Assert.Single(Assert.Single((await CustomDetails()).Items).Modifiers).ModifierOptionId);
            Assert.Equal(404,(await orders.ChangeItemAsync(tenant,other,actor,custom,line,null,1,2,null,OrderItemAction.Customize,ct,variant,[paneer])).StatusCode);
            var replacements=await Task.WhenAll(Customize(1,[paneer]),Customize(1,[paneer]));
            Assert.Equal(new[]{200,409},replacements.Select(x=>x.StatusCode).OrderBy(x=>x).ToArray());
            var replaced=await CustomDetails();
            Assert.Equal(line,Assert.Single(replaced.Items).Id);
            Assert.Equal(1020m,replaced.Subtotal);
            Assert.Equal(2L,replaced.Order.Version);
            Assert.Equal(paneer,Assert.Single(Assert.Single(replaced.Items).Modifiers).ModifierOptionId);
            await Sql("UPDATE public.modifier_options SET price=70 WHERE id=@id",("id",paneer));
            Assert.Equal(409,(await orders.ConfirmAsync(tenant,outlet,actor,custom,2,ct)).StatusCode);
            Assert.Equal(1020m,(await CustomDetails()).Subtotal);
            await Sql("UPDATE public.modifier_options SET price=60,is_available=false WHERE id=@id",("id",paneer));
            Assert.Equal(409,(await orders.ConfirmAsync(tenant,outlet,actor,custom,2,ct)).StatusCode);
            Assert.Equal(409,(await Customize(2,[paneer])).StatusCode);
            await Sql("UPDATE public.modifier_options SET is_available=true WHERE id=@id",("id",paneer));
            Assert.Equal(200,(await orders.ConfirmAsync(tenant,outlet,actor,custom,2,ct)).StatusCode);
            Assert.Equal(409,(await Customize(3,[cheese])).StatusCode);
            Assert.Equal(1020m,(await CustomDetails()).Subtotal);
            Assert.Equal(4L,(long)(await Sql("SELECT count(*) FROM public.restaurant_order_events WHERE order_id=@id",("id",custom)))!);
            // Optional second gate: both pending override schemas must be installed in the disposable DB.
            if(Environment.GetEnvironmentVariable("HOS_ORDER_TEST_OUTLET_PRICING")=="YES"){
                var enabledConfig=new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?>{
                    ["ConnectionStrings:DefaultConnection"]=connection,["OutletPricing:Enabled"]="true"}).Build();
                var priced=new OrderRepository(enabledConfig);
                var variants=new OutletVariantRepository(enabledConfig);
                var modifiers=new OutletModifierRepository(enabledConfig);
                Assert.Equal(200,(await variants.WriteAsync(tenant,outlet,actor,variant,480m,true,false,ct)).StatusCode);
                Assert.Equal(200,(await modifiers.WriteAsync(tenant,outlet,actor,cheese,0m,true,false,ct)).StatusCode);
                Assert.Equal(404,(await variants.WriteAsync(tenant,outlet,actor,Guid.NewGuid(),0m,true,false,ct)).StatusCode);
                var pricedOrder=Guid.NewGuid();var pricedLine=Guid.NewGuid();
                Assert.Equal(201,(await Create(pricedOrder)).StatusCode);
                var result=await priced.ChangeItemAsync(tenant,outlet,actor,pricedOrder,pricedLine,menu,0,2,null,OrderItemAction.Add,ct,variant,[cheese]);
                Assert.Equal(200,result.StatusCode);
                Assert.Equal(960m,Assert.IsType<OrderDetails>(result.Data).Subtotal);
                Assert.Equal(200,(await modifiers.WriteAsync(tenant,outlet,actor,cheese,null,true,true,ct)).StatusCode);
                Assert.Equal(409,(await priced.ConfirmAsync(tenant,outlet,actor,pricedOrder,1,ct)).StatusCode);
                var refreshed=await priced.ChangeItemAsync(tenant,outlet,actor,pricedOrder,pricedLine,null,1,2,null,OrderItemAction.Customize,ct,variant,[cheese]);
                Assert.Equal(200,refreshed.StatusCode);
                Assert.Equal(1040m,Assert.IsType<OrderDetails>(refreshed.Data).Subtotal);
                Assert.Equal(200,(await variants.WriteAsync(tenant,outlet,actor,variant,null,false,false,ct)).StatusCode);
                Assert.Equal(409,(await priced.ConfirmAsync(tenant,outlet,actor,pricedOrder,2,ct)).StatusCode);
                Assert.Equal(200,(await variants.WriteAsync(tenant,outlet,actor,variant,480m,true,false,ct)).StatusCode);
                Assert.Equal(200,(await priced.ConfirmAsync(tenant,outlet,actor,pricedOrder,2,ct)).StatusCode);
                Assert.Equal(200,(await variants.WriteAsync(tenant,outlet,actor,variant,0m,true,false,ct)).StatusCode);
                Assert.Equal(1040m,Assert.IsType<OrderDetails>((await priced.DetailsAsync(tenant,outlet,actor,pricedOrder,ct)).Data).Subtotal);
                Assert.Equal(1020m,(await CustomDetails()).Subtotal);
                Assert.Equal(200,(await variants.WriteAsync(tenant,outlet,actor,variant,null,true,true,ct)).StatusCode);
            }
            var draft=Guid.NewGuid();
            Assert.Equal(201,(await Create(draft)).StatusCode);
            Assert.Equal(200,(await orders.CancelAsync(tenant,outlet,actor,draft,0,"Test cancellation",ct)).StatusCode);
            Assert.Equal(409,(await orders.CancelAsync(tenant,outlet,actor,draft,0,"Retry",ct)).StatusCode);
            Assert.Equal(204,(await dining.ChangeAsync(tenant,outlet,actor,raceTable,LiveTableAction.Open,0,2,ct)).StatusCode);
            var cancellationTable=await Table();
            Assert.Equal(204,(await dining.ChangeAsync(tenant,outlet,actor,cancellationTable,LiveTableAction.Open,0,2,ct)).StatusCode);
            var cancellationRow=await Row(cancellationTable);
            var emptyDraft=Guid.NewGuid();
            Assert.Equal(201,(await orders.CreateAsync(tenant,outlet,actor,cancellationRow.SessionId!.Value,emptyDraft,ct)).StatusCode);
            var blocked=await Close(cancellationTable,cancellationRow.Version);
            Assert.Equal(409,blocked.StatusCode);
            Assert.Contains("1 draft",blocked.Error!);
            Assert.Equal(cancellationRow,await Row(cancellationTable));
            Assert.Equal(400,(await orders.CancelAsync(tenant,outlet,actor,emptyDraft,0,"   ",ct)).StatusCode);
            Assert.Equal(400,(await orders.CancelAsync(tenant,outlet,actor,emptyDraft,0,new string('x',501),ct)).StatusCode);
            Assert.Equal(400,(await orders.CancelAsync(tenant,outlet,actor,emptyDraft,-1,"Valid reason",ct)).StatusCode);
            Assert.Equal(409,(await orders.CancelAsync(tenant,outlet,actor,emptyDraft,1,"Stale version",ct)).StatusCode);
            Assert.Equal(404,(await orders.CancelAsync(tenant,other,actor,emptyDraft,0,"Wrong outlet",ct)).StatusCode);
            await Assert.ThrowsAsync<LiveDiningAccessException>(()=>orders.CancelAsync(tenant,outlet,Guid.NewGuid(),emptyDraft,0,"Unauthorized",ct));
            Assert.Equal(200,(await orders.CancelAsync(tenant,outlet,actor,emptyDraft,0,"  Closure test  ",ct)).StatusCode);
            Assert.Equal(204,(await Close(cancellationTable,cancellationRow.Version)).StatusCode);
            Assert.Equal("cleaning",(await Row(cancellationTable)).Status);
            var audit=Assert.IsType<OrderAuditPage>((await orders.EventsAsync(tenant,outlet,actor,emptyDraft,0,1,ct)).Data);
            Assert.True(audit.HasMore);
            Assert.Equal("created",Assert.Single(audit.Events).EventType);
            var last=Assert.IsType<OrderAuditPage>((await orders.EventsAsync(tenant,outlet,actor,emptyDraft,1,1,ct)).Data);
            Assert.False(last.HasMore);
            var cancelledEvent=Assert.Single(last.Events);
            Assert.Equal(1L,cancelledEvent.Version);
            Assert.Equal("cancelled",cancelledEvent.EventType);
            Assert.Equal(actor,cancelledEvent.ActorId);
            Assert.Equal("Closure test",cancelledEvent.Reason);
            Assert.Equal(404,(await orders.EventsAsync(tenant,other,actor,emptyDraft,0,50,ct)).StatusCode);
            Assert.Equal(404,(await orders.EventsAsync(tenant,outlet,actor,Guid.NewGuid(),0,50,ct)).StatusCode);
            Assert.Equal(400,(await orders.EventsAsync(tenant,outlet,actor,emptyDraft,-1,50,ct)).StatusCode);
            Assert.Equal(400,(await orders.EventsAsync(tenant,outlet,actor,emptyDraft,0,101,ct)).StatusCode);
            await Assert.ThrowsAsync<LiveDiningAccessException>(()=>orders.EventsAsync(tenant,outlet,Guid.NewGuid(),emptyDraft,0,50,ct));
            // Batch summaries must distinguish empty, closed and foreign sessions.
            var raceSession=(await Row(raceTable)).SessionId!.Value;
            async Task<OrderDataResult> Summaries(params Guid[] ids)=>await orders.SessionSummariesAsync(tenant,outlet,actor,ids,ct);
            var empty=Assert.Single(Assert.IsAssignableFrom<IReadOnlyList<SessionOrderSummary>>((await Summaries(raceSession)).Data));
            Assert.Equal(0L,empty.DraftCount);
            Assert.Equal(0L,empty.ConfirmedCount);
            Assert.Equal(0m,empty.DraftSubtotal);
            Assert.Equal(0m,empty.ConfirmedSubtotal);
            Assert.Equal(400,(await Summaries()).StatusCode);
            Assert.Equal(400,(await Summaries(Guid.Empty)).StatusCode);
            Assert.Equal(400,(await Summaries(Enumerable.Repeat(session,101).ToArray())).StatusCode);
            Assert.Equal(404,(await Summaries(session,Guid.NewGuid())).StatusCode);
            Assert.Equal(404,(await Summaries(cancellationRow.SessionId!.Value)).StatusCode);
            Assert.Equal(404,(await orders.SessionSummariesAsync(tenant,other,actor,[session],ct)).StatusCode);
            await Assert.ThrowsAsync<LiveDiningAccessException>(()=>orders.SessionSummariesAsync(tenant,outlet,Guid.NewGuid(),[session],ct));
            await Assert.ThrowsAsync<LiveDiningAccessException>(()=>orders.SessionSummariesAsync(Guid.NewGuid(),outlet,actor,[session],ct));
            var batch=Assert.IsAssignableFrom<IReadOnlyList<SessionOrderSummary>>((await Summaries(session,raceSession,session)).Data);
            Assert.Equal(2,batch.Count);
            var combined=batch.Single(x=>x.SessionId==session);
            var pricingEnabled=Environment.GetEnvironmentVariable("HOS_ORDER_TEST_OUTLET_PRICING")=="YES";
            Assert.Equal(pricingEnabled?4L:3L,combined.ConfirmedCount);
            Assert.Equal(2L,combined.CancelledCount);
            Assert.Equal(0L,combined.DraftCount);
            Assert.Equal(0m,combined.DraftSubtotal);
            Assert.Equal(original.Subtotal+900m+1020m+(pricingEnabled?1040m:0m),combined.ConfirmedSubtotal);
            // Use an independent session so earlier summary assertions remain deterministic.
            var auditTable=await Table();
            Assert.Equal(204,(await dining.ChangeAsync(tenant,outlet,actor,auditTable,LiveTableAction.Open,0,2,ct)).StatusCode);
            var auditSession=(await Row(auditTable)).SessionId!.Value;
            var auditOrder=Guid.NewGuid();var auditLine=Guid.NewGuid();
            Assert.Equal(201,(await orders.CreateAsync(tenant,outlet,actor,auditSession,auditOrder,ct)).StatusCode);
            Assert.Equal(200,(await orders.ChangeItemAsync(tenant,outlet,actor,auditOrder,auditLine,menu,0,2,null,OrderItemAction.Add,ct,variant,[cheese])).StatusCode);
            async Task<OrderDetails> AuditDetails()=>Assert.IsType<OrderDetails>((await orders.DetailsAsync(tenant,outlet,actor,auditOrder,ct)).Data);
            async Task<OrderAuditPage> AuditEvents(int offset=0,int limit=100)=>Assert.IsType<OrderAuditPage>((await orders.EventsAsync(tenant,outlet,actor,auditOrder,offset,limit,ct)).Data);
            var snapshot=await AuditDetails();
            await Sql("INSERT INTO public.restaurant_order_events(order_id,tenant_id,outlet_id,version,event_type,actor_id) VALUES(@id,@t,@o,2,'edited',@a)",("id",auditOrder),("t",tenant),("o",outlet),("a",actor));
            Assert.Equal(409,(await orders.CancelAsync(tenant,outlet,actor,auditOrder,1,"Rollback test",ct)).StatusCode);
            Assert.Equal(snapshot.Order,(await AuditDetails()).Order);
            Assert.Equal(snapshot.Subtotal,(await AuditDetails()).Subtotal);
            await Sql("DELETE FROM public.restaurant_order_events WHERE order_id=@id AND version=2",("id",auditOrder));
            Assert.Equal(2,(await AuditEvents()).Events.Count);
            await Assert.ThrowsAsync<LiveDiningAccessException>(()=>orders.EventsAsync(Guid.NewGuid(),outlet,actor,auditOrder,0,50,ct));
            await Assert.ThrowsAsync<LiveDiningAccessException>(()=>orders.CancelAsync(Guid.NewGuid(),outlet,actor,auditOrder,1,"Wrong tenant",ct));
            var cancelRace=orders.CancelAsync(tenant,outlet,actor,auditOrder,1,"Concurrent cancellation",ct);
            var confirmRace=orders.ConfirmAsync(tenant,outlet,actor,auditOrder,1,ct);
            await Task.WhenAll(cancelRace,confirmRace);
            Assert.Equal(new[]{200,409},new[]{cancelRace.Result.StatusCode,confirmRace.Result.StatusCode}.OrderBy(x=>x).ToArray());
            var final=await AuditDetails();
            Assert.Equal(cancelRace.Result.StatusCode==200?"cancelled":"confirmed",final.Order.Status);
            Assert.Equal(2L,final.Order.Version);
            Assert.Equal(snapshot.Subtotal,final.Subtotal);
            Assert.Equal(auditLine,Assert.Single(final.Items).Id);
            Assert.Equal(cheese,Assert.Single(Assert.Single(final.Items).Modifiers).ModifierOptionId);
            var events=(await AuditEvents()).Events;
            Assert.Equal(new long[]{0,1,2},events.Select(e=>e.Version).ToArray());
            Assert.Equal(final.Order.Status,events[2].EventType);
            Assert.Equal(actor,events[2].ActorId);
            if(final.Order.Status=="cancelled")Assert.Equal("Concurrent cancellation",events[2].Reason);
            Assert.Empty((await AuditEvents(3,1)).Events);
            Assert.False((await AuditEvents(3,1)).HasMore);
            Assert.Equal(409,(await orders.CancelAsync(tenant,outlet,actor,auditOrder,2,"Repeat cancellation",ct)).StatusCode);
            Assert.Equal(events.ToArray(),(await AuditEvents()).Events.ToArray());
            // Replaying creation must not reset a cancelled order or append audit events.
            var replay=await orders.CreateAsync(tenant,outlet,actor,cancellationRow.SessionId!.Value,emptyDraft,ct);
            Assert.Equal(200,replay.StatusCode);
            Assert.Equal("cancelled",replay.Order!.Status);
            Assert.Equal(1L,replay.Order.Version);
            var replayEvents=Assert.IsType<OrderAuditPage>((await orders.EventsAsync(tenant,outlet,actor,emptyDraft,0,100,ct)).Data);
            Assert.Equal(new long[]{0,1},replayEvents.Events.Select(e=>e.Version).ToArray());
            Assert.Equal(409,(await orders.CreateAsync(tenant,outlet,actor,auditSession,emptyDraft,ct)).StatusCode);
            // Force a confirmation audit collision; the status and version must roll back.
            var rollbackOrder=Guid.NewGuid();var rollbackLine=Guid.NewGuid();
            Assert.Equal(201,(await orders.CreateAsync(tenant,outlet,actor,auditSession,rollbackOrder,ct)).StatusCode);
            Assert.Equal(200,(await orders.ChangeItemAsync(tenant,outlet,actor,rollbackOrder,rollbackLine,menu,0,1,null,OrderItemAction.Add,ct,variant,[cheese])).StatusCode);
            var rollbackBefore=Assert.IsType<OrderDetails>((await orders.DetailsAsync(tenant,outlet,actor,rollbackOrder,ct)).Data);
            await Sql("INSERT INTO public.restaurant_order_events(order_id,tenant_id,outlet_id,version,event_type,actor_id) VALUES(@id,@t,@o,2,'edited',@a)",("id",rollbackOrder),("t",tenant),("o",outlet),("a",actor));
            Assert.Equal(409,(await orders.ConfirmAsync(tenant,outlet,actor,rollbackOrder,1,ct)).StatusCode);
            var rollbackAfter=Assert.IsType<OrderDetails>((await orders.DetailsAsync(tenant,outlet,actor,rollbackOrder,ct)).Data);
            Assert.Equal(rollbackBefore.Order,rollbackAfter.Order);
            Assert.Equal(rollbackBefore.Subtotal,rollbackAfter.Subtotal);
            await Sql("DELETE FROM public.restaurant_order_events WHERE order_id=@id AND version=2",("id",rollbackOrder));
            Assert.Equal(200,(await orders.ConfirmAsync(tenant,outlet,actor,rollbackOrder,1,ct)).StatusCode);
            var committedEvents=Assert.IsType<OrderAuditPage>((await orders.EventsAsync(tenant,outlet,actor,rollbackOrder,0,100,ct)).Data);
            Assert.Equal(new[]{"created","edited","confirmed"},committedEvents.Events.Select(e=>e.EventType).ToArray());
            // Catalog identity changes must reject confirmation without changing snapshots.
            var identityOrder=Guid.NewGuid();var identityLine=Guid.NewGuid();
            Assert.Equal(201,(await orders.CreateAsync(tenant,outlet,actor,auditSession,identityOrder,ct)).StatusCode);
            Assert.Equal(200,(await orders.ChangeItemAsync(tenant,outlet,actor,identityOrder,identityLine,menu,0,1,null,OrderItemAction.Add,ct,variant,[cheese])).StatusCode);
            async Task<OrderDetails> IdentityDetails()=>Assert.IsType<OrderDetails>((await orders.DetailsAsync(tenant,outlet,actor,identityOrder,ct)).Data);
            var identityBefore=await IdentityDetails();
            async Task RejectIdentity(){
                Assert.Equal(409,(await orders.ConfirmAsync(tenant,outlet,actor,identityOrder,1,ct)).StatusCode);
                var actual=await IdentityDetails();
                Assert.Equal(identityBefore.Order,actual.Order);
                Assert.Equal(identityBefore.Subtotal,actual.Subtotal);
                Assert.Equal(identityBefore.Items.Select(x=>(x.Id,x.UnitPrice)),actual.Items.Select(x=>(x.Id,x.UnitPrice)));
                Assert.Equal(2L,(long)(await Sql("SELECT count(*) FROM public.restaurant_order_events WHERE order_id=@id",("id",identityOrder)))!);
            }
            await Sql("UPDATE public.menu_items SET name='Renamed test item' WHERE id=@id",("id",menu));
            await RejectIdentity();
            await Sql("UPDATE public.menu_items SET name='Test paneer' WHERE id=@id",("id",menu));
            await Sql("UPDATE public.menu_item_variants SET name='Renamed variant' WHERE id=@id",("id",variant));
            await RejectIdentity();
            await Sql("UPDATE public.menu_item_variants SET name='Large' WHERE id=@id",("id",variant));
            await Sql("UPDATE public.modifier_options SET name='Renamed option' WHERE id=@id",("id",cheese));
            await RejectIdentity();
            await Sql("UPDATE public.modifier_options SET name='Cheese' WHERE id=@id",("id",cheese));
            await Sql("UPDATE public.menu_categories SET is_active=false WHERE id=@id",("id",category));
            await RejectIdentity();
            await Sql("UPDATE public.menu_categories SET is_active=true WHERE id=@id",("id",category));
            Assert.Equal(200,(await orders.ConfirmAsync(tenant,outlet,actor,identityOrder,1,ct)).StatusCode);
            await Sql("UPDATE public.menu_items SET name='After confirmation' WHERE id=@id",("id",menu));
            Assert.Equal(identityBefore.Subtotal,(await IdentityDetails()).Subtotal);
            Assert.Equal(identityBefore.Items.Select(x=>x.ItemName),(await IdentityDetails()).Items.Select(x=>x.ItemName));
            await Sql("UPDATE public.menu_items SET name='Test paneer' WHERE id=@id",("id",menu));
            var raceRow=await Row(raceTable);var raceId=Guid.NewGuid();
            var createRace=orders.CreateAsync(tenant,outlet,actor,raceRow.SessionId!.Value,raceId,ct);
            var closeRace=Close(raceTable,raceRow.Version);
            await Task.WhenAll(createRace,closeRace);
            Assert.True((createRace.Result.StatusCode==201 && closeRace.Result.StatusCode==409)||(createRace.Result.StatusCode==409 && closeRace.Result.StatusCode==204));
        }finally{
            await using var cleanup=db.CreateCommand();
            cleanup.CommandText="""
                DELETE FROM public.restaurant_order_events WHERE outlet_id=ANY(@ids);
                DELETE FROM public.restaurant_order_item_modifiers WHERE outlet_id=ANY(@ids);
                DELETE FROM public.restaurant_order_items WHERE outlet_id=ANY(@ids);
                DELETE FROM public.restaurant_orders WHERE outlet_id=ANY(@ids);
                DELETE FROM public.dining_session_table_assignments WHERE outlet_id=ANY(@ids);
                DELETE FROM public.dining_sessions WHERE outlet_id=ANY(@ids);
                DELETE FROM public.live_dining_tables WHERE outlet_id=ANY(@ids);
                DELETE FROM public.outlet_menu_items WHERE outlet_id=ANY(@ids);
                DELETE FROM public.outlets WHERE id=ANY(@ids);
                DELETE FROM public.menu_items WHERE id=@menu AND tenant_id=@tenant;
                DELETE FROM public.menu_categories WHERE id=@category AND tenant_id=@tenant;
                """;
            cleanup.Parameters.AddWithValue("ids",outlets.ToArray());cleanup.Parameters.AddWithValue("menu",menu);cleanup.Parameters.AddWithValue("category",category);cleanup.Parameters.AddWithValue("tenant",tenant);
            await cleanup.ExecuteNonQueryAsync(CancellationToken.None);
        }
    }
}
