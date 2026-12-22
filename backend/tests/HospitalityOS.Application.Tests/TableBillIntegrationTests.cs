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

            // Settle with cash in one step. Cash that does not cover the bill keeps nothing, so the cashier can correct it.
            var total=preview.Totals.TotalMinor;
            var cashierScope=scope with {ActorId=cashier};
            var ledger=Assert.IsType<BillPaymentLedger>((await billing.LedgerAsync(scope,billId,ct)).Data);
            var shortCash=await billing.SettleCashAsync(cashierScope,session,new(billId,ledger.Version,Guid.NewGuid(),total-100,total-100,Guid.NewGuid()),ct);
            Assert.Equal(("not_fully_paid",BillingOutcome.Conflict),(shortCash.ErrorCode,shortCash.Outcome));
            ledger=Assert.IsType<BillPaymentLedger>((await billing.LedgerAsync(scope,billId,ct)).Data);
            Assert.Equal((0L,0),(ledger.PaidMinor,ledger.Payments.Count));
            var cash=new SessionCashSettleRequest(billId,ledger.Version,Guid.NewGuid(),total,total+5000,Guid.NewGuid());
            var settledCash=await billing.SettleCashAsync(cashierScope,session,cash,ct);
            Assert.True(settledCash.Outcome==BillingOutcome.Success,$"settle cash {settledCash.Outcome} {settledCash.ErrorCode}");
            Assert.Equal((total,5000L,0L),(settledCash.Data!.Payment.AmountMinor,settledCash.Data.Payment.ChangeMinor,settledCash.Data.Payment.RemainingMinor));
            Assert.Equal(2,settledCash.Data.Settlement.CompletedOrders.Count);
            // Tapping again after a lost answer returns the same payment and settlement instead of collecting twice.
            var replay=await billing.SettleCashAsync(cashierScope,session,cash,ct);
            Assert.Equal(BillingOutcome.Success,replay.Outcome);
            Assert.Equal(settledCash.Data.Payment.Id,replay.Data!.Payment.Id);
            Assert.Equal(1L,(long)(await Sql("SELECT count(*) FROM public.restaurant_bill_payments WHERE bill_id=@b",("b",billId)))!);
            Assert.Equal(0L,(long)(await Sql("SELECT count(*) FROM public.restaurant_orders WHERE session_id=@s AND status<>'completed'",("s",session)))!);

            // Tips and dues: the quick table pays part in cash (leaving a tip) and leaves the rest due against its customer.
            var quickSession=quick.Ticket!.SessionId;
            foreach(var kitchenTicket in (await tickets.TicketAsync(tenant,outlet,owner,quickSession,ct)).Ticket!.Rounds.SelectMany(r=>r.KitchenTickets)){
                var version=kitchenTicket.Version;
                foreach(var step in new[]{"start","ready","serve"})
                    Assert.Equal(200,(await kot.TransitionAsync(tenant,outlet,owner,kitchenTicket.Id,version++,step,ct)).StatusCode);
            }
            var quickEstimate=Assert.IsType<SessionEstimate>((await billing.CashierEstimateAsync(cashierScope,quickSession,ct)).Data);
            var quickAsk=Assert.IsType<BillRequestReceipt>((await billing.CashierRequestAsync(cashierScope,quickSession,new(Guid.NewGuid(),quickEstimate.Revision),ct)).Data);
            var quickPreview=Assert.IsType<SessionInvoice>((await billing.PreviewSessionAsync(scope,quickSession,new(quickAsk.RequestId,quickEstimate.Revision),ct)).Data);
            var quickBill=(await billing.IssueSessionAsync(scope,quickSession,new(quickAsk.RequestId,Guid.NewGuid(),quickPreview.PreviewFingerprint),ct)).Data!.BillId!.Value;
            var quickTotal=quickPreview.Totals.TotalMinor;
            Assert.True(quickTotal>2000,$"quick total {quickTotal}");
            var cashPart=quickTotal-2000;
            var mixed=new SessionCashSettleRequest(quickBill,0,Guid.NewGuid(),cashPart,cashPart+1500,Guid.NewGuid(),TipMinor:500,DueMinor:2000,DueOperationId:Guid.NewGuid());
            // A due needs a customer on the table; without one nothing is kept.
            var noCustomer=await billing.SettleCashAsync(cashierScope,quickSession,mixed,ct);
            Assert.Equal(("customer_required_for_due",BillingOutcome.Conflict),(noCustomer.ErrorCode,noCustomer.Outcome));
            Assert.Equal(0L,(long)(await Sql("SELECT count(*) FROM public.restaurant_bill_payments WHERE bill_id=@b",("b",quickBill)))!);
            var customer=(Guid)(await Sql("INSERT INTO public.restaurant_customers(tenant_id,phone,display_name) VALUES(@t,@p,'Due fixture') RETURNING id",
                ("t",tenant),("p","+9198"+Random.Shared.Next(10000000,99999999))))!;
            await Sql("INSERT INTO public.dining_session_customers(session_id,outlet_id,tenant_id,customer_id,linked_by) VALUES(@s,@o,@t,@c,@u)",
                ("s",quickSession),("o",outlet),("t",tenant),("c",customer),("u",owner));
            var settledDue=await billing.SettleCashAsync(cashierScope,quickSession,mixed,ct);
            Assert.True(settledDue.Outcome==BillingOutcome.Success,$"settle with due {settledDue.Outcome} {settledDue.ErrorCode}");
            Assert.Equal((cashPart,500L,1000L),(settledDue.Data!.Payment.AmountMinor,settledDue.Data.Payment.TipMinor,settledDue.Data.Payment.ChangeMinor));
            Assert.Equal((PaymentMethod.Due,2000L,0L),(settledDue.Data.Due!.Method,settledDue.Data.Due.AmountMinor,settledDue.Data.Due.RemainingMinor));
            Assert.Equal(customer,await Sql("SELECT due_customer_id FROM public.restaurant_bill_payments WHERE bill_id=@b AND method='due'",("b",quickBill)));
            Assert.Equal(500L,(long)(await Sql("SELECT tip_minor FROM public.restaurant_bill_payments WHERE bill_id=@b AND method='cash'",("b",quickBill)))!);
            var mixedReplay=await billing.SettleCashAsync(cashierScope,quickSession,mixed,ct);
            Assert.Equal((BillingOutcome.Success,settledDue.Data.Due.Id),(mixedReplay.Outcome,mixedReplay.Data!.Due!.Id));
            Assert.Equal(2L,(long)(await Sql("SELECT count(*) FROM public.restaurant_bill_payments WHERE bill_id=@b",("b",quickBill)))!);
            var quickReceipt=Assert.IsType<BillReceipt>((await billing.ReceiptAsync(scope,quickBill,ct)).Data);
            Assert.Equal(2000L,quickReceipt.DueMinor);
            // The bill keeps the restaurant's print settings and the outlet details they show, as they were when it was issued.
            var layout=Assert.IsType<ReceiptLayout>(quickReceipt.Layout);
            Assert.Equal(("Table bill fixture",true,false,"center","normal",true,false),
                (layout.OutletName,layout.ShowGstin,layout.ShowAddress,layout.HeaderAlign,layout.TextSize,layout.ShowItemRate,layout.ShowItemTax));
            var preferences=new ReceiptPreferencesRepository(config);
            var before=(await preferences.GetAsync(tenant,ct))!;
            Assert.Equal(("","center","normal"),(before.Header,before.HeaderAlign,before.TextSize));
            try{
                var changed=(await preferences.SaveAsync(tenant,before with {Header="Fresh food",TextSize="large",ShowAddress=true,ShowItemTax=true},ct))!;
                Assert.Equal(("Fresh food","large",true,true),(changed.Header,changed.TextSize,changed.ShowAddress,changed.ShowItemTax));
                Assert.Equal(layout,(await billing.ReceiptAsync(scope,quickBill,ct)).Data!.Layout);
            }finally{await preferences.SaveAsync(tenant,before,ct);}

            // The due shows in the outlet's dues list and is collected in parts, never more than is owed.
            IDuesRepository dues=billing;
            var open=Assert.IsType<DueList>((await dues.ListAsync(cashierScope,false,ct)).Data);
            var entry=Assert.Single(open.Dues,d=>d.BillId==quickBill);
            Assert.Equal((2000L,0L,2000L,"Due fixture"),(entry.DueMinor,entry.CollectedMinor,entry.OutstandingMinor,entry.CustomerName));
            Assert.Equal(("more_than_due",BillingOutcome.Conflict),await Collect(new(Guid.NewGuid(),2500,2500)));
            Assert.Equal(BillingOutcome.Forbidden,(await dues.CollectAsync(scope with {ActorId=waiter},entry.PaymentId,new(Guid.NewGuid(),100,100),ct)).Outcome);
            var part=new DueCollectRequest(Guid.NewGuid(),1500,2000);
            var first=await dues.CollectAsync(cashierScope,entry.PaymentId,part,ct);
            Assert.Equal((BillingOutcome.Created,500L,500L),(first.Outcome,first.Data!.ChangeMinor,first.Data.OutstandingMinor));
            var again=await dues.CollectAsync(cashierScope,entry.PaymentId,part,ct);
            Assert.Equal((BillingOutcome.Success,first.Data.Id),(again.Outcome,again.Data!.Id));
            var rest=await dues.CollectAsync(cashierScope,entry.PaymentId,new(Guid.NewGuid(),500,500),ct);
            Assert.Equal((BillingOutcome.Created,0L),(rest.Outcome,rest.Data!.OutstandingMinor));
            Assert.DoesNotContain(Assert.IsType<DueList>((await dues.ListAsync(cashierScope,false,ct)).Data).Dues,d=>d.BillId==quickBill);
            Assert.Contains(Assert.IsType<DueList>((await dues.ListAsync(cashierScope,true,ct)).Data).Dues,d=>d.BillId==quickBill&&d.OutstandingMinor==0);
            async Task<(string?,BillingOutcome)> Collect(DueCollectRequest r){var x=await dues.CollectAsync(cashierScope,entry.PaymentId,r,ct);return (x.ErrorCode,x.Outcome);}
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
