using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

/// <summary>Cancelling sent items against a disposable database: reasons, manager approval, kitchen slips and what the bill sees.</summary>
public sealed class ItemCancellationIntegrationTests
{
    [OrderDisposableFact]
    public async Task SentItemsAreCancelledBillCorrectlyWithApproval()
    {
        var connection=Environment.GetEnvironmentVariable("HOS_ORDER_TEST_CONNECTION")
            ?? throw new InvalidOperationException("Set disposable test connection.");
        var tenant=Guid.Parse(Environment.GetEnvironmentVariable("HOS_ORDER_TEST_TENANT")!);
        var owner=Guid.Parse(Environment.GetEnvironmentVariable("HOS_ORDER_TEST_OWNER")!);
        var config=new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?>{["ConnectionStrings:DefaultConnection"]=AppLogin.For(connection)}).Build();
        var dining=new LiveDiningRepository(config);
        var orders=new OrderRepository(config);
        var kot=new KotRepository(config);
        IDiningTicketRepository tickets=orders;
        using var timeout=new CancellationTokenSource(TimeSpan.FromSeconds(120));
        var ct=timeout.Token;
        await using var db=new NpgsqlConnection(connection);
        await db.OpenAsync(ct);
        async Task<object?> Sql(string sql,params (string,object)[] args){
            await using var cmd=new NpgsqlCommand(sql,db);
            foreach(var (name,value) in args)cmd.Parameters.AddWithValue(name,value);
            return await cmd.ExecuteScalarAsync(ct);
        }
        Assert.Equal("YES",await Sql("SELECT current_setting('hospitalityos.disposable',true)"));
        var outlet=Guid.NewGuid();var category=Guid.NewGuid();var hot=Guid.NewGuid();var cold=Guid.NewGuid();
        var naan=Guid.NewGuid();var chaas=Guid.NewGuid();var dal=Guid.NewGuid();
        var waiter=Guid.NewGuid();var otherWaiter=Guid.NewGuid();var manager=Guid.NewGuid();
        var members=new List<Guid>();
        try{
            await Sql("INSERT INTO public.outlets(id,tenant_id,name) VALUES(@o,@t,'Cancel fixture')",("o",outlet),("t",tenant));
            foreach(var (user,role) in new[]{(waiter,"waiter"),(otherWaiter,"waiter"),(manager,"manager")}){
                await Sql("INSERT INTO auth.users(id,email) VALUES(@u,@e)",("u",user),("e",user+"@example.invalid"));
                var member=(Guid)(await Sql("INSERT INTO public.tenant_members(tenant_id,user_id,role) VALUES(@t,@u,@r) RETURNING id",("t",tenant),("u",user),("r",role)))!;
                members.Add(member);
                await Sql("INSERT INTO public.staff_outlet_assignments(tenant_id,member_id,outlet_id) VALUES(@t,@m,@o)",("t",tenant),("m",member),("o",outlet));
            }
            var area=(Guid)(await Sql("INSERT INTO public.dining_areas(outlet_id,name) VALUES(@o,'Main') RETURNING id",("o",outlet)))!;
            var table=(Guid)(await Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(@o,@a,'C1',4) RETURNING id",("o",outlet),("a",area)))!;
            Assert.Equal(204,(await dining.ChangeAsync(tenant,outlet,owner,table,LiveTableAction.Open,0,2,ct)).StatusCode);
            var session=(await dining.ReadAsync(tenant,outlet,owner,ct)).Single(x=>x.TableId==table).SessionId!.Value;
            await Sql("INSERT INTO public.menu_categories(id,tenant_id,name,slug) VALUES(@c,@t,'Cancel test',@slug)",("c",category),("t",tenant),("slug",category.ToString()));
            await Sql("INSERT INTO public.kitchen_stations(id,tenant_id,outlet_id,name) VALUES(@a,@t,@o,'Tandoor'),(@b,@t,@o,'Bar')",("a",hot),("b",cold),("t",tenant),("o",outlet));
            await Sql("""
                INSERT INTO public.menu_items(id,tenant_id,category_id,station_id,name,base_price) VALUES
                (@naan,@t,@c,@hot,'Butter Naan',60),(@chaas,@t,@c,@cold,'Masala Chaas',50),(@dal,@t,@c,@hot,'Dal Makhani',240)
                """,("naan",naan),("chaas",chaas),("dal",dal),("t",tenant),("c",category),("hot",hot),("cold",cold));

            static SendRoundLine Line(Guid menu,int quantity)=>new(Guid.NewGuid(),menu,null,[],quantity,null);
            async Task<DiningTicket> Send(params SendRoundLine[] lines){
                var result=await tickets.SendRoundAsync(tenant,outlet,waiter,session,new(Guid.NewGuid(),lines,null,false),ct);
                Assert.Equal(201,result.StatusCode);return result.Ticket!;
            }
            Task<CancelItemResult> Cancel(Guid actor,Guid item,int quantity,string outcome="no_charge",string reason="wrong_item",string? note=null,Guid? approver=null,Guid? operation=null)
                =>tickets.CancelItemAsync(tenant,outlet,actor,item,new(operation??Guid.NewGuid(),quantity,reason,note,outcome,approver),ct);
            async Task<long> Count(string sql)=>(long)(await Sql(sql,("o",outlet)))!;
            var billing=new BillingRepository(config);
            // The payable estimate prices confirmed rounds only when the outlet has an approved tax policy, so give the fixture one.
            var taxCategory=(string)(await Sql("SELECT tax_category FROM public.menu_items WHERE id=@m",("m",naan)))!;
            var policy=$"Billing:Policies:{tenant:D}:{outlet:D}:";
            config[policy+"Approved"]="true";
            config[policy+"Receipt:Approved"]="true";config[policy+"Receipt:Series"]="TEST";config[policy+"Receipt:SellerLegalName"]="Test seller";
            config[policy+"Receipt:SellerAddress"]="Test address";config[policy+"Receipt:Gstin"]="TESTGSTIN";
            config[policy+"Categories:"+taxCategory+":Treatment"]="IntraState";config[policy+"Categories:"+taxCategory+":PriceMode"]="Exclusive";
            config[policy+"Categories:"+taxCategory+":CgstBps"]="250";config[policy+"Categories:"+taxCategory+":SgstBps"]="250";config[policy+"Categories:"+taxCategory+":IgstBps"]="0";
            async Task<long> PreviewMinor(Guid order,long version){
                var preview=await billing.PreviewAsync(new BillingScope(tenant,outlet,owner),new BillPreviewRequest(order,version,Array.Empty<RequestedItemDiscount>(),null),ct);
                Assert.True(preview.Outcome==BillingOutcome.Success,$"Preview outcome {preview.Outcome} {preview.ErrorCode}");
                return Assert.IsType<BillPreview>(preview.Data).Totals.TotalMinor;
            }

            // The waiter sends 3 naan (hot station) and 1 chaas (bar). Nothing is cooking yet.
            var ticket=await Send(Line(naan,3),Line(chaas,1));
            var naanLine=ticket.Rounds.Single().Lines.Single(l=>l.MenuItemId==naan);
            var chaasLine=ticket.Rounds.Single().Lines.Single(l=>l.MenuItemId==chaas);
            Assert.Equal(230m,ticket.Subtotal);

            // Malformed cancels are refused before touching the database.
            Assert.Equal("invalid_cancel",(await Cancel(waiter,chaasLine.ItemId,0)).Code);
            Assert.Equal("invalid_cancel",(await Cancel(waiter,chaasLine.ItemId,1,reason:"nonsense")).Code);
            Assert.Equal("invalid_cancel",(await Cancel(waiter,chaasLine.ItemId,1,reason:"other")).Code);
            Assert.Equal("invalid_cancel",(await Cancel(waiter,chaasLine.ItemId,1,outcome:"charge")).Code);
            Assert.Equal("not_found",(await Cancel(waiter,Guid.NewGuid(),1)).Code);
            Assert.Equal(0L,await Count("SELECT count(*) FROM public.restaurant_order_item_cancellations WHERE outlet_id=@o"));

            // Before cooking, the waiter cancels the whole chaas for free. The bar ticket has nothing left, so it is closed and a CANCELLED slip is queued.
            var operation=Guid.NewGuid();
            var gone=await Cancel(waiter,chaasLine.ItemId,1,reason:"changed_mind",operation:operation);
            Assert.Equal(201,gone.StatusCode);
            Assert.DoesNotContain(gone.Ticket!.Rounds.Single().Lines,l=>l.MenuItemId==chaas);
            Assert.Equal(180m,gone.Ticket.Subtotal);
            var record=Assert.Single(gone.Ticket.Rounds.Single().Cancellations);
            Assert.Equal(("Masala Chaas",1,"changed_mind","no_charge","queued"),(record.ItemName,record.Quantity,record.ReasonCode,record.Outcome,record.KitchenStatus));
            Assert.Equal("served",gone.Ticket.Rounds.Single().KitchenTickets.Single(k=>k.StationName=="Bar").Status);
            Assert.Equal("queued",gone.Ticket.Rounds.Single().KitchenTickets.Single(k=>k.StationName=="Tandoor").Status);
            Assert.Equal(1L,await Count("SELECT count(*) FROM public.restaurant_kot_print_jobs WHERE outlet_id=@o AND kind='cancelled'"));

            // A retry returns the same answer without a second cancel; reusing the id for something else is refused.
            var replay=await Cancel(waiter,chaasLine.ItemId,1,reason:"changed_mind",operation:operation);
            Assert.Equal(200,replay.StatusCode);Assert.True(replay.Replayed);
            Assert.Equal("operation_conflict",(await Cancel(waiter,chaasLine.ItemId,1,reason:"wrong_item",operation:operation)).Code);
            Assert.Equal("already_cancelled",(await Cancel(waiter,chaasLine.ItemId,1)).Code);
            Assert.Equal(1L,await Count("SELECT count(*) FROM public.restaurant_order_item_cancellations WHERE outlet_id=@o"));
            Assert.Equal(1L,await Count("SELECT count(*) FROM public.restaurant_kot_print_jobs WHERE outlet_id=@o AND kind='cancelled'"));

            // Part of a quantity: one of three naan goes, two remain on the bill.
            var partial=await Cancel(waiter,naanLine.ItemId,1,reason:"long_wait");
            Assert.Equal(201,partial.StatusCode);
            Assert.Equal(2,partial.Ticket!.Rounds.Single().Lines.Single(l=>l.MenuItemId==naan).Quantity);
            Assert.Equal(120m,partial.Ticket.Subtotal);
            Assert.Equal("queued",partial.Ticket.Rounds.Single().KitchenTickets.Single(k=>k.StationName=="Tandoor").Status);
            Assert.Equal(400,(await Cancel(waiter,naanLine.ItemId,3)).StatusCode);
            // The kitchen screen shows what is left to cook and what was cancelled.
            var onScreen=Assert.IsType<KotDetail>((await kot.DetailAsync(tenant,outlet,owner,partial.Ticket.Rounds.Single().KitchenTickets.Single(k=>k.StationName=="Tandoor").Id,ct)).Data);
            Assert.Equal((2,1),(onScreen.Lines.Single().Quantity,onScreen.Lines.Single().CancelledQuantity));

            // Once the kitchen starts cooking, the waiter alone cannot cancel; a waiter without the right cannot approve either.
            var hotTicket=partial.Ticket.Rounds.Single().KitchenTickets.Single(k=>k.StationName=="Tandoor");
            Assert.Equal(200,(await kot.TransitionAsync(tenant,outlet,owner,hotTicket.Id,hotTicket.Version,"start",ct)).StatusCode);
            Assert.Equal("approval_required",(await Cancel(waiter,naanLine.ItemId,1)).Code);
            Assert.Equal("approval_invalid",(await Cancel(waiter,naanLine.ItemId,1,approver:otherWaiter)).Code);
            Assert.Equal(2L,await Count("SELECT count(*) FROM public.restaurant_order_item_cancellations WHERE outlet_id=@o"));

            // The manager approves (by holding the right): the waiter's device sends the manager's verified id. The cancel records both people.
            var approved=await Cancel(waiter,naanLine.ItemId,1,reason:"quality_issue",approver:manager);
            Assert.Equal(201,approved.StatusCode);
            Assert.Equal(1,approved.Ticket!.Rounds.Single().Lines.Single(l=>l.MenuItemId==naan).Quantity);
            Assert.Equal(60m,approved.Ticket.Subtotal);
            Assert.Equal(manager,(Guid)(await Sql("SELECT approved_by FROM public.restaurant_order_item_cancellations WHERE outlet_id=@o AND kitchen_status='preparing'",("o",outlet)))!);

            // The cooked naan was wasted and the manager decides the guest still pays: it stays on the bill and is recorded as a charged cancel.
            var charged=await Cancel(waiter,naanLine.ItemId,1,outcome:"charge",reason:"wrong_item",approver:manager);
            Assert.Equal(201,charged.StatusCode);
            Assert.Equal(60m,charged.Ticket!.Subtotal);
            Assert.Contains(charged.Ticket.Rounds.Single().Cancellations,x=>x.Outcome=="charge");
            Assert.Equal("already_cancelled",(await Cancel(waiter,naanLine.ItemId,1,approver:manager)).Code);
            // Nothing is left to cook, so the Tandoor ticket is closed and the bill is no longer held up by the kitchen.
            Assert.Equal("served",charged.Ticket.Rounds.Single().KitchenTickets.Single(k=>k.StationName=="Tandoor").Status);
            Assert.True(await Sql("SELECT public.bill_request_blocker(@s)",("s",session)) is null or DBNull);

            // The kitchen is done with the first round, so its bill can be previewed: the cancelled chaas and the free naan are gone, the charged naan is billed with 5% tax.
            Assert.Equal(6300L,await PreviewMinor(charged.Ticket.Rounds.Single().OrderId,1));

            // A second round shows the rules also hold for a later send, and the owner holds the right on their own.
            var later=await Send(Line(dal,2));
            var dalLine=later.Rounds.Last().Lines.Single();
            Assert.Equal(201,(await Cancel(owner,dalLine.ItemId,2,reason:"out_of_stock")).StatusCode);
            Assert.Equal(60m,(await tickets.TicketAsync(tenant,outlet,owner,session,ct)).Ticket!.Subtotal);
            Assert.Equal("served",(await tickets.TicketAsync(tenant,outlet,owner,session,ct)).Ticket!.Rounds.Last().KitchenTickets.Single().Status);

            // The activity log has one entry for each cancel, whoever retried it, and names a second person only when there was one.
            Assert.Equal(5L,await Count("SELECT count(*) FROM hospitality_private.audit_event WHERE outlet_id=@o AND action='item.cancelled'"));
            Assert.Equal(2L,await Count("SELECT count(*) FROM hospitality_private.audit_event WHERE outlet_id=@o AND action='item.cancelled' AND details?'approvedBy'"));
            Assert.Equal(waiter,(Guid)(await Sql("""
                SELECT actor_id FROM hospitality_private.audit_event WHERE outlet_id=@o AND subject_name='Butter Naan' AND reason='quality issue'
                  AND details @> '{"quantity":1,"quantityBefore":2,"valueMinor":6000,"kitchen":"preparing","stillCharged":false,"place":"Table C1"}'
                """,("o",outlet)))!);

            // Once a bill exists nothing can be cancelled.
            await Sql("UPDATE public.restaurant_orders SET status='completed',version=version+1 WHERE outlet_id=@o AND id=(SELECT id FROM public.restaurant_orders WHERE outlet_id=@o ORDER BY created_at LIMIT 1)",("o",outlet));
            Assert.Equal("bill_issued",(await Cancel(owner,naanLine.ItemId,1,approver:manager)).Code);
        }finally{
            await using var cleanup=db.CreateCommand();
            cleanup.CommandText="""
                DELETE FROM public.restaurant_kot_print_jobs WHERE outlet_id=@o;
                DELETE FROM public.restaurant_kot_events WHERE outlet_id=@o;
                DELETE FROM public.restaurant_kot_lines WHERE outlet_id=@o;
                DELETE FROM public.restaurant_kot_tickets WHERE outlet_id=@o;
                ALTER TABLE public.restaurant_order_item_cancellations DISABLE TRIGGER immutable_item_cancellations;
                DELETE FROM public.restaurant_order_item_cancellations WHERE outlet_id=@o;
                ALTER TABLE public.restaurant_order_item_cancellations ENABLE TRIGGER immutable_item_cancellations;
                DELETE FROM public.restaurant_order_events WHERE outlet_id=@o;
                DELETE FROM public.restaurant_order_item_modifiers WHERE outlet_id=@o;
                DELETE FROM public.restaurant_order_items WHERE outlet_id=@o;
                DELETE FROM public.restaurant_orders WHERE outlet_id=@o;
                DELETE FROM public.dining_session_table_assignments WHERE outlet_id=@o;
                DELETE FROM public.dining_sessions WHERE outlet_id=@o;
                DELETE FROM public.live_dining_tables WHERE outlet_id=@o;
                DELETE FROM public.menu_items WHERE category_id=@c;
                DELETE FROM public.kitchen_stations WHERE outlet_id=@o;
                DELETE FROM public.menu_categories WHERE id=@c;
                DELETE FROM public.staff_outlet_assignments WHERE outlet_id=@o;
                DELETE FROM public.outlets WHERE id=@o;
                DELETE FROM public.tenant_members WHERE user_id=ANY(@users);
                DELETE FROM auth.users WHERE id=ANY(@users);
                """;
            cleanup.Parameters.AddWithValue("o",outlet);cleanup.Parameters.AddWithValue("c",category);
            cleanup.Parameters.AddWithValue("users",new[]{waiter,otherWaiter,manager});
            await cleanup.ExecuteNonQueryAsync(CancellationToken.None);
        }
    }
}
