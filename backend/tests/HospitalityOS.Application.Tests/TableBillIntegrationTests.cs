using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

/// <summary>The Bill step of the table ticket against a disposable database: one bill for every KOT on a table, paid and settled.</summary>
public sealed class TableBillIntegrationTests
{
    [OrderDisposableFact]
    public async Task OneBillCoversEveryKotOnTheTableThenIsPaidAndSettled()
    {
        var connection=Environment.GetEnvironmentVariable("HOS_ORDER_TEST_CONNECTION")
            ?? throw new InvalidOperationException("Set disposable test connection.");
        var tenant=Guid.Parse(Environment.GetEnvironmentVariable("HOS_ORDER_TEST_TENANT")!);
        var owner=Guid.Parse(Environment.GetEnvironmentVariable("HOS_ORDER_TEST_OWNER")!);
        var config=new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?>{["ConnectionStrings:DefaultConnection"]=connection}).Build();
        var dining=new LiveDiningRepository(config);
        var orders=new OrderRepository(config);
        IDiningTicketRepository tickets=orders;
        var billing=new BillingRepository(config);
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
        var outlet=Guid.NewGuid();var category=Guid.NewGuid();var hot=Guid.NewGuid();
        var naan=Guid.NewGuid();var dal=Guid.NewGuid();var cashier=Guid.NewGuid();var waiter=Guid.NewGuid();
        var members=new List<Guid>();
        var scope=new BillingScope(tenant,outlet,owner);
        try{
            await Sql("INSERT INTO public.outlets(id,tenant_id,name) VALUES(@o,@t,'Table bill fixture')",("o",outlet),("t",tenant));
            foreach(var (user,role) in new[]{(cashier,"cashier"),(waiter,"waiter")}){
                await Sql("INSERT INTO auth.users(id,email) VALUES(@u,@e)",("u",user),("e",user+"@example.invalid"));
                var member=(Guid)(await Sql("INSERT INTO public.tenant_members(tenant_id,user_id,role) VALUES(@t,@u,@r) RETURNING id",("t",tenant),("u",user),("r",role)))!;
                members.Add(member);
                await Sql("INSERT INTO public.staff_outlet_assignments(tenant_id,member_id,outlet_id) VALUES(@t,@m,@o)",("t",tenant),("m",member),("o",outlet));
            }
            var area=(Guid)(await Sql("INSERT INTO public.dining_areas(outlet_id,name) VALUES(@o,'Main') RETURNING id",("o",outlet)))!;
            var legacyTable=(Guid)(await Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(@o,@a,'L1',4) RETURNING id",("o",outlet),("a",area)))!;
            var table=(Guid)(await Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(@o,@a,'B1',4) RETURNING id",("o",outlet),("a",area)))!;
            await Sql("INSERT INTO public.menu_categories(id,tenant_id,name,slug) VALUES(@c,@t,'Table bill',@slug)",("c",category),("t",tenant),("slug",category.ToString()));
            await Sql("INSERT INTO public.kitchen_stations(id,tenant_id,outlet_id,name) VALUES(@a,@t,@o,'Tandoor')",("a",hot),("t",tenant),("o",outlet));
            await Sql("INSERT INTO public.menu_items(id,tenant_id,category_id,station_id,name,base_price) VALUES(@naan,@t,@c,@hot,'Butter Naan',60),(@dal,@t,@c,@hot,'Dal Makhani',240)",
                ("naan",naan),("dal",dal),("t",tenant),("c",category),("hot",hot));
            var taxCategory=(string)(await Sql("SELECT tax_category FROM public.menu_items WHERE id=@m",("m",naan)))!;
            var policy=$"Billing:Policies:{tenant:D}:{outlet:D}:";
            config[policy+"Approved"]="true";
            config[policy+"Receipt:Approved"]="true";config[policy+"Receipt:Series"]="TBL";config[policy+"Receipt:SellerLegalName"]="Test seller";
            config[policy+"Receipt:SellerAddress"]="Test address";config[policy+"Receipt:Gstin"]="TESTGSTIN";
            config[policy+"Categories:"+taxCategory+":Treatment"]="IntraState";config[policy+"Categories:"+taxCategory+":PriceMode"]="Exclusive";
            config[policy+"Categories:"+taxCategory+":CgstBps"]="250";config[policy+"Categories:"+taxCategory+":SgstBps"]="250";config[policy+"Categories:"+taxCategory+":IgstBps"]="0";

            // Without the outlet setting a table opens the old way and cannot have a table bill.
            Assert.Equal(204,(await dining.ChangeAsync(tenant,outlet,owner,legacyTable,LiveTableAction.Open,0,2,ct)).StatusCode);
            Assert.Equal("legacy",await Sql("SELECT billing_mode FROM public.dining_sessions WHERE outlet_id=@o AND table_id=@t",("o",outlet),("t",legacyTable)));
            // Turning the table bill on makes new tables open in session billing mode.
            config[policy+"TableBillEnabled"]="true";
            Assert.Equal(204,(await dining.ChangeAsync(tenant,outlet,owner,table,LiveTableAction.Open,0,2,ct)).StatusCode);
            var session=(await dining.ReadAsync(tenant,outlet,owner,ct)).Single(x=>x.TableId==table).SessionId!.Value;
            Assert.Equal("session",await Sql("SELECT billing_mode FROM public.dining_sessions WHERE id=@s",("s",session)));
            var legacySession=(await dining.ReadAsync(tenant,outlet,owner,ct)).Single(x=>x.TableId==legacyTable).SessionId!.Value;
            Assert.Equal(BillingOutcome.NotFound,(await billing.CashierStatusAsync(scope,legacySession,ct)).Outcome);

            // The first KOT on a free table opens it in session billing mode too, and that table can then be billed as one.
            var quickTable=(Guid)(await Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(@o,@a,'Q1',4) RETURNING id",("o",outlet),("a",area)))!;
            var quick=await new OrderRepository(config).OpenAndSendRoundAsync(tenant,outlet,waiter,quickTable,new(Guid.NewGuid(),[new(Guid.NewGuid(),naan,null,[],1,null)],null,false),ct);
            Assert.True(quick.StatusCode==201,$"open and send {quick.StatusCode} {quick.Code} {quick.Error}");
            Assert.Equal("session",await Sql("SELECT billing_mode FROM public.dining_sessions WHERE id=@s",("s",quick.Ticket!.SessionId)));

            static SendRoundLine Line(Guid menu,int quantity)=>new(Guid.NewGuid(),menu,null,[],quantity,null);
            foreach(var lines in new[]{new[]{Line(naan,2),Line(dal,1)},new[]{Line(naan,4)}}){
                Assert.Equal(201,(await tickets.SendRoundAsync(tenant,outlet,waiter,session,new(Guid.NewGuid(),lines,null,false),ct)).StatusCode);
            }
            // Staff without billing rights cannot read or ask for the table bill.
            Assert.Equal(BillingOutcome.Forbidden,(await billing.CashierEstimateAsync(scope with {ActorId=waiter},session,ct)).Outcome);

            // The cashier reads what the table owes and asks for the bill with the amount they saw.
            var estimate=Assert.IsType<SessionEstimate>((await billing.CashierEstimateAsync(scope with {ActorId=cashier},session,ct)).Data);
            Assert.NotNull(estimate.ConfirmedPayableMinor);
            // While the kitchen has not served everything the bill is not ready; the request is kept and shows as waiting.
            var kot=new KotRepository(config);
            var waitingEstimate=Assert.IsType<SessionEstimate>((await billing.CashierEstimateAsync(scope,session,ct)).Data);
            Assert.Equal("waiting",(await billing.CashierRequestAsync(scope,session,new(Guid.NewGuid(),waitingEstimate.Revision),ct)).Data!.Status);
            foreach(var kitchenTicket in (await tickets.TicketAsync(tenant,outlet,owner,session,ct)).Ticket!.Rounds.SelectMany(r=>r.KitchenTickets)){
                var version=kitchenTicket.Version;
                foreach(var step in new[]{"start","ready","serve"})
                    Assert.Equal(200,(await kot.TransitionAsync(tenant,outlet,owner,kitchenTicket.Id,version++,step,ct)).StatusCode);
            }
            estimate=Assert.IsType<SessionEstimate>((await billing.CashierEstimateAsync(scope with {ActorId=cashier},session,ct)).Data);
            var asked=await billing.CashierRequestAsync(scope with {ActorId=cashier},session,new(Guid.NewGuid(),estimate.Revision),ct);
            Assert.Equal(BillingOutcome.Success,asked.Outcome);
            var receipt=Assert.IsType<BillRequestReceipt>(asked.Data);
            Assert.Equal("ready",receipt.Status);
            Assert.Equal("ready",Assert.IsType<WaiterBillStatus>((await billing.CashierStatusAsync(scope with {ActorId=cashier},session,ct)).Data).Status);
            // A request made against an old amount is refused.
            Assert.Equal("stale_revision",(await billing.CashierRequestAsync(scope with {ActorId=cashier},session,new(Guid.NewGuid(),new string('A',64)),ct)).ErrorCode);

            // One preview and one issued bill cover all three KOT lines.
            var preview=Assert.IsType<SessionInvoice>((await billing.PreviewSessionAsync(scope,session,new(receipt.RequestId,estimate.Revision),ct)).Data);
            Assert.Equal(3,preview.Lines.Count);
            Assert.Equal(2,preview.Coverage.Count);
            var issued=await billing.IssueSessionAsync(scope,session,new(receipt.RequestId,Guid.NewGuid(),preview.PreviewFingerprint),ct);
            Assert.Equal(BillingOutcome.Created,issued.Outcome);
            var billId=issued.Data!.BillId!.Value;
            Assert.Equal(1L,(long)(await Sql("SELECT count(*) FROM public.restaurant_bills WHERE outlet_id=@o",("o",outlet)))!);
            Assert.Equal(2L,(long)(await Sql("SELECT count(*) FROM public.restaurant_bill_orders WHERE bill_id=@b",("b",billId)))!);
            var afterIssue=Assert.IsType<WaiterBillStatus>((await billing.CashierStatusAsync(scope with {ActorId=cashier},session,ct)).Data);
            Assert.Equal(("issued",billId),(afterIssue.Status,afterIssue.BillId));
            // The ticket now shows the bill as issued, so no more items can be sent.
            Assert.True((await tickets.TicketAsync(tenant,outlet,owner,session,ct)).Ticket!.BillIssued);

            // Pay in full with cash, then settle: both orders complete and the table is released for billing.
            var total=preview.Totals.TotalMinor;
            var ledger=Assert.IsType<BillPaymentLedger>((await billing.LedgerAsync(scope,billId,ct)).Data);
            var paid=await billing.RecordAsync(scope,new(billId,Guid.NewGuid(),ledger.Version,PaymentMethod.Cash,total,total),ct);
            Assert.True(paid.Outcome is BillingOutcome.Created or BillingOutcome.Success,$"payment {paid.Outcome} {paid.ErrorCode}");
            ledger=Assert.IsType<BillPaymentLedger>((await billing.LedgerAsync(scope,billId,ct)).Data);
            Assert.Equal(("paid",0L),(ledger.Status,ledger.RemainingMinor));
            var settled=await billing.SettleAsync(scope with {ActorId=cashier},session,new(billId,ledger.Version,Guid.NewGuid()),ct);
            Assert.Equal(BillingOutcome.Success,settled.Outcome);
            Assert.Equal(2,settled.Data!.CompletedOrders.Count);
            Assert.Equal(0L,(long)(await Sql("SELECT count(*) FROM public.restaurant_orders WHERE session_id=@s AND status<>'completed'",("s",session)))!);
        }finally{
            await using var cleanup=db.CreateCommand();
            cleanup.CommandText="""
                DELETE FROM public.restaurant_kot_print_jobs WHERE outlet_id=@o;
                DELETE FROM public.restaurant_kot_events WHERE outlet_id=@o;
                DELETE FROM public.restaurant_kot_lines WHERE outlet_id=@o;
                DELETE FROM public.restaurant_kot_tickets WHERE outlet_id=@o;
                DELETE FROM public.restaurant_order_events WHERE outlet_id=@o;
                DELETE FROM public.restaurant_order_item_modifiers WHERE outlet_id=@o;
                DELETE FROM public.restaurant_order_items WHERE outlet_id=@o;
                DELETE FROM public.dining_session_table_assignments WHERE outlet_id=@o;
                DELETE FROM public.live_dining_tables WHERE outlet_id=@o;
                DELETE FROM public.menu_items WHERE category_id=@c;
                DELETE FROM public.kitchen_stations WHERE outlet_id=@o;
                DELETE FROM public.menu_categories WHERE id=@c;
                """;
            cleanup.Parameters.AddWithValue("o",outlet);cleanup.Parameters.AddWithValue("c",category);
            try{await cleanup.ExecuteNonQueryAsync(CancellationToken.None);}catch(PostgresException){/* billing rows are append-only; the disposable database is discarded */}
        }
    }
}
