using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

/// <summary>The Bill step of the table ticket against a disposable database: one bill for every KOT on a table, paid and settled.</summary>
[Collection(TenantBillSettings.Collection)]
public sealed class TableBillIntegrationTests
{
    [OrderDisposableFact]
    public async Task OneBillCoversEveryKotOnTheTableThenIsPaidAndSettled()
    {
        var connection=Environment.GetEnvironmentVariable("HOS_ORDER_TEST_CONNECTION")
            ?? throw new InvalidOperationException("Set disposable test connection.");
        var tenant=Guid.Parse(Environment.GetEnvironmentVariable("HOS_ORDER_TEST_TENANT")!);
        var owner=Guid.Parse(Environment.GetEnvironmentVariable("HOS_ORDER_TEST_OWNER")!);
        var config=new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?>{["ConnectionStrings:DefaultConnection"]=AppLogin.For(connection)}).Build();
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
            // The order screen's price check gives the same total the table owes, adds the dishes not sent yet, and saves nothing.
            var requestsBefore=await Sql("SELECT count(*) FROM public.session_bill_requests WHERE session_id=@s",("s",session));
            var running=Assert.IsType<BillQuote>((await billing.QuoteAsync(scope with {ActorId=cashier},new(session,[]),ct)).Data);
            Assert.Equal(estimate.ConfirmedPayableMinor,running.TotalMinor);
            var withMore=Assert.IsType<BillQuote>((await billing.QuoteAsync(scope with {ActorId=cashier},new(session,[new(naan,6000,1),new(null,1000,2)]),ct)).Data);
            Assert.Equal(running.SubtotalMinor+8000,withMore.SubtotalMinor);
            Assert.True(withMore.TaxMinor>running.TaxMinor);
            Assert.Equal(BillingOutcome.Forbidden,(await billing.QuoteAsync(scope with {ActorId=waiter},new(session,[]),ct)).Outcome);
            Assert.Equal(BillingOutcome.Invalid,(await billing.QuoteAsync(scope,new(null,[new(Guid.NewGuid(),100,1)]),ct)).Outcome);
            Assert.Equal(requestsBefore,await Sql("SELECT count(*) FROM public.session_bill_requests WHERE session_id=@s",("s",session)));
            // A dine-in bill can be asked for and printed before the food is served. Only settling waits.
            var kot=new KotRepository(config);
            var early=Assert.IsType<SessionEstimate>((await billing.CashierEstimateAsync(scope,session,ct)).Data);
            Assert.Equal("ready",(await billing.CashierRequestAsync(scope,session,new(Guid.NewGuid(),early.Revision),ct)).Data!.Status);
            estimate=Assert.IsType<SessionEstimate>((await billing.CashierEstimateAsync(scope with {ActorId=cashier},session,ct)).Data);
            var asked=await billing.CashierRequestAsync(scope with {ActorId=cashier},session,new(Guid.NewGuid(),estimate.Revision),ct);
            Assert.Equal(BillingOutcome.Success,asked.Outcome);
            var receipt=Assert.IsType<BillRequestReceipt>(asked.Data);
            Assert.Equal("ready",receipt.Status);
            Assert.Equal("ready",Assert.IsType<WaiterBillStatus>((await billing.CashierStatusAsync(scope with {ActorId=cashier},session,ct)).Data).Status);
            // A request made against an old amount is refused.
            Assert.Equal("stale_revision",(await billing.CashierRequestAsync(scope with {ActorId=cashier},session,new(Guid.NewGuid(),new string('A',64)),ct)).ErrorCode);

            // Coupons: a cashier cannot give a 10% manual discount when the owner limit is 0, but an owner coupon still applies.
            await Sql("INSERT INTO public.restaurant_coupons(tenant_id,outlet_id,code,kind,value,min_subtotal_minor,active) VALUES(@t,@o,'SAVE10','percentage',1000,0,true),(@t,@o,'OLD10','percentage',1000,0,false),(@t,@o,'BIGMIN','fixed',5000,99999900,true)",
                ("t",tenant),("o",outlet));
            var cashierScope=scope with {ActorId=cashier};
            Assert.Equal("discount_over_limit",(await billing.PreviewSessionAsync(cashierScope,session,new(receipt.RequestId,estimate.Revision,new(DiscountKind.Percentage,1000)),ct)).ErrorCode);
            Assert.Equal("coupon_inactive",(await billing.PreviewSessionAsync(cashierScope,session,new(receipt.RequestId,estimate.Revision,new(DiscountKind.Percentage,1000),"OLD10"),ct)).ErrorCode);
            Assert.Equal("coupon_below_minimum",(await billing.PreviewSessionAsync(cashierScope,session,new(receipt.RequestId,estimate.Revision,new(DiscountKind.Fixed,5000),"BIGMIN"),ct)).ErrorCode);
            Assert.Equal("coupon_not_found",(await billing.PreviewSessionAsync(cashierScope,session,new(receipt.RequestId,estimate.Revision,new(DiscountKind.Percentage,1000),"NOPE"),ct)).ErrorCode);
            var couponOffer=await orders.ResolveCouponAsync(tenant,outlet,cashier, "SAVE10", ct);
            Assert.Equal(200,couponOffer.StatusCode);
            Assert.Equal(409,(await orders.ResolveCouponAsync(tenant,outlet,cashier,"OLD10",ct)).StatusCode);
            Assert.Equal("coupon_inactive",(await orders.ResolveCouponAsync(tenant,outlet,cashier,"OLD10",ct)).ConflictCode);

            // One preview and one issued bill cover all three KOT lines.
            var preview=Assert.IsType<SessionInvoice>((await billing.PreviewSessionAsync(cashierScope,session,new(receipt.RequestId,estimate.Revision,new(DiscountKind.Percentage,1000),"SAVE10"),ct)).Data);
            Assert.Equal(3,preview.Lines.Count);
            Assert.Equal(2,preview.Coverage.Count);
            Assert.Equal("SAVE10",preview.CouponCode);
            Assert.True(preview.Totals.DiscountMinor>0);
            var issued=await billing.IssueSessionAsync(cashierScope,session,new(receipt.RequestId,Guid.NewGuid(),preview.PreviewFingerprint,new(DiscountKind.Percentage,1000),"SAVE10"),ct);
            Assert.Equal(BillingOutcome.Created,issued.Outcome);
            var billId=issued.Data!.BillId!.Value;
            Assert.Equal(cashier,await Sql("SELECT actor_id FROM hospitality_private.audit_event WHERE outlet_id=@o AND action='bill.discounted' AND details @> '{\"coupon\":\"SAVE10\",\"discountMinor\":6000}'",("o",outlet)));
            Assert.Equal(1L,(long)(await Sql("SELECT count(*) FROM public.restaurant_bills WHERE outlet_id=@o",("o",outlet)))!);
            Assert.Equal(2L,(long)(await Sql("SELECT count(*) FROM public.restaurant_bill_orders WHERE bill_id=@b",("b",billId)))!);
            var afterIssue=Assert.IsType<WaiterBillStatus>((await billing.CashierStatusAsync(scope with {ActorId=cashier},session,ct)).Data);
            Assert.Equal(("issued",billId),(afterIssue.Status,afterIssue.BillId));
            // The ticket now shows the bill as issued, so no more items can be sent.
            Assert.True((await tickets.TicketAsync(tenant,outlet,owner,session,ct)).Ticket!.BillIssued);

            // Settle with cash in one step. Cash that does not cover the bill keeps nothing, so the cashier can correct it.
            var total=preview.Totals.TotalMinor;
            var billed=Assert.IsType<BillReceipt>((await billing.ReceiptAsync(scope,billId,ct)).Data);
            Assert.Equal("SAVE10",billed.Bill.CouponCode);
            var ledger=Assert.IsType<BillPaymentLedger>((await billing.LedgerAsync(scope,billId,ct)).Data);
            async Task<SessionOrderSummary> Floor()=>Assert.Single(Assert.IsAssignableFrom<IEnumerable<SessionOrderSummary>>((await orders.SessionSummariesAsync(tenant,outlet,owner,[session],ct)).Data));
            Assert.False((await Floor()).PartiallyPaid);
            var shortCash=await billing.SettleCashAsync(cashierScope,session,new(billId,ledger.Version,Guid.NewGuid(),total-100,total-100,Guid.NewGuid()),ct);
            Assert.Equal(("not_fully_paid",BillingOutcome.Conflict),(shortCash.ErrorCode,shortCash.Outcome));
            ledger=Assert.IsType<BillPaymentLedger>((await billing.LedgerAsync(scope,billId,ct)).Data);
            Assert.Equal((0L,0),(ledger.PaidMinor,ledger.Payments.Count));
            // A part payment leaves the bill open and marks the floor tile as partially paid.
            var partPay=await billing.RecordAsync(cashierScope,new(billId,Guid.NewGuid(),ledger.Version,PaymentMethod.Upi,60,null,TipMinor:500),ct);
            Assert.True(partPay.Outcome==BillingOutcome.Created,$"part payment {partPay.Outcome} {partPay.ErrorCode}");
            // The tip is charged on top and never pays the bill.
            Assert.Equal((total-60,500L),(partPay.Data!.RemainingMinor,partPay.Data.TipMinor));
            // An Other payment says what it was, can be switched off, and is replayed by the same operation only.
            var other=new RecordPaymentRequest(billId,Guid.NewGuid(),partPay.Data.ResultingBillVersion,PaymentMethod.Other,40,null,Note:"Paytm wallet");
            Assert.Equal(BillingOutcome.Invalid,(await billing.RecordAsync(cashierScope,other with {Note=null},ct)).Outcome);
            await Sql("UPDATE public.tenants SET payment_other=false WHERE id=@t",("t",tenant));
            Assert.Equal("other_payment_disabled",(await billing.RecordAsync(cashierScope,other,ct)).ErrorCode);
            await Sql("UPDATE public.tenants SET payment_other=true WHERE id=@t",("t",tenant));
            var wallet=await billing.RecordAsync(cashierScope,other,ct);
            Assert.True(wallet.Outcome==BillingOutcome.Created,$"other payment {wallet.Outcome} {wallet.ErrorCode}");
            Assert.Equal((PaymentMethod.Other,"Paytm wallet",total-100),(wallet.Data!.Method,wallet.Data.Note,wallet.Data.RemainingMinor));
            Assert.Equal((BillingOutcome.Success,wallet.Data.Id),((await billing.RecordAsync(cashierScope,other,ct)) is var sameTap?(sameTap.Outcome,sameTap.Data!.Id):default));
            Assert.Equal("operation_conflict",(await billing.RecordAsync(cashierScope,other with {Note="Voucher"},ct)).ErrorCode);
            ledger=Assert.IsType<BillPaymentLedger>((await billing.LedgerAsync(scope,billId,ct)).Data);
            Assert.Equal(("partially_paid",100L,total-100),(ledger.Status,ledger.PaidMinor,ledger.RemainingMinor));
            Assert.True((await Floor()).PartiallyPaid);
            var cash=new SessionCashSettleRequest(billId,ledger.Version,Guid.NewGuid(),ledger.RemainingMinor,ledger.RemainingMinor+5000,Guid.NewGuid());
            // The food is not served yet, so settling is refused and no cash is kept.
            var tooSoon=await billing.SettleCashAsync(cashierScope,session,cash,ct);
            Assert.Equal(("unserved",BillingOutcome.Conflict),(tooSoon.ErrorCode,tooSoon.Outcome));
            Assert.Equal(2L,(long)(await Sql("SELECT count(*) FROM public.restaurant_bill_payments WHERE bill_id=@b",("b",billId)))!);
            Assert.True(Assert.IsType<WaiterBillStatus>((await billing.CashierStatusAsync(cashierScope,session,ct)).Data).ServeFirst);
            foreach(var kitchenTicket in (await tickets.TicketAsync(tenant,outlet,owner,session,ct)).Ticket!.Rounds.SelectMany(r=>r.KitchenTickets)){
                var version=kitchenTicket.Version;
                foreach(var step in new[]{"start","ready","serve"})
                    Assert.Equal(200,(await kot.TransitionAsync(tenant,outlet,owner,kitchenTicket.Id,version++,step,ct)).StatusCode);
            }
            Assert.False(Assert.IsType<WaiterBillStatus>((await billing.CashierStatusAsync(cashierScope,session,ct)).Data).ServeFirst);
            var settledCash=await billing.SettleCashAsync(cashierScope,session,cash,ct);
            Assert.True(settledCash.Outcome==BillingOutcome.Success,$"settle cash {settledCash.Outcome} {settledCash.ErrorCode}");
            Assert.Equal((total-100,5000L,0L),(settledCash.Data!.Payment.AmountMinor,settledCash.Data.Payment.ChangeMinor,settledCash.Data.Payment.RemainingMinor));
            Assert.Equal(2,settledCash.Data.Settlement.CompletedOrders.Count);
            // The cashier's payment closes the visit and frees the table at once, with no separate step.
            var freed=(await dining.ReadAsync(tenant,outlet,owner,ct)).Single(x=>x.TableId==table);
            Assert.Equal(("available",(Guid?)null),(freed.Status,freed.SessionId));
            Assert.True((bool)(await Sql("SELECT closed_at IS NOT NULL FROM public.dining_sessions WHERE id=@s",("s",session)))!);
            // Tapping again after a lost answer returns the same payment and settlement instead of collecting twice.
            var replay=await billing.SettleCashAsync(cashierScope,session,cash,ct);
            Assert.Equal(BillingOutcome.Success,replay.Outcome);
            Assert.Equal(settledCash.Data.Payment.Id,replay.Data!.Payment.Id);
            Assert.Equal(3L,(long)(await Sql("SELECT count(*) FROM public.restaurant_bill_payments WHERE bill_id=@b",("b",billId)))!);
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

            // P3-03: split bill by equal portions or items. Payment shares on one bill stay separate.
            var splitTable=(Guid)(await Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(@o,@a,'S1',4) RETURNING id",("o",outlet),("a",area)))!;
            Assert.Equal(204,(await dining.ChangeAsync(tenant,outlet,owner,splitTable,LiveTableAction.Open,0,2,ct)).StatusCode);
            var splitSession=(await dining.ReadAsync(tenant,outlet,owner,ct)).Single(x=>x.TableId==splitTable).SessionId!.Value;
            Assert.Equal(201,(await tickets.SendRoundAsync(tenant,outlet,waiter,splitSession,new(Guid.NewGuid(),[Line(naan,2),Line(dal,1)],null,false),ct)).StatusCode);
            foreach(var kitchenTicket in (await tickets.TicketAsync(tenant,outlet,owner,splitSession,ct)).Ticket!.Rounds.SelectMany(r=>r.KitchenTickets)){
                var version=kitchenTicket.Version;
                foreach(var step in new[]{"start","ready","serve"})
                    Assert.Equal(200,(await kot.TransitionAsync(tenant,outlet,owner,kitchenTicket.Id,version++,step,ct)).StatusCode);
            }
            var splitEstimate=Assert.IsType<SessionEstimate>((await billing.CashierEstimateAsync(cashierScope,splitSession,ct)).Data);
            var splitAsk=Assert.IsType<BillRequestReceipt>((await billing.CashierRequestAsync(cashierScope,splitSession,new(Guid.NewGuid(),splitEstimate.Revision),ct)).Data);
            var splitPreview=Assert.IsType<SessionInvoice>((await billing.PreviewSessionAsync(cashierScope,splitSession,new(splitAsk.RequestId,splitEstimate.Revision),ct)).Data);
            var equal=await billing.SplitSessionAsync(cashierScope,splitSession,new(Guid.NewGuid(),"equal",2,splitAsk.RequestId,splitEstimate.Revision),ct);
            Assert.True(equal.Outcome==BillingOutcome.Created,$"equal split {equal.Outcome} {equal.ErrorCode}");
            Assert.Equal(2,equal.Data!.Bills.Count);
            Assert.Equal(splitPreview.Totals.TotalMinor,equal.Data.Bills.Sum(b=>b.TotalMinor));
            Assert.Equal(2,equal.Data.Bills.Select(b=>b.BillNumber).Distinct().Count());
            Assert.True(equal.Data.CanUndo);
            var splitStatus=Assert.IsType<WaiterBillStatus>((await billing.CashierStatusAsync(cashierScope,splitSession,ct)).Data);
            Assert.Equal(2,splitStatus.SplitBills!.Count);
            Assert.True((await tickets.TicketAsync(tenant,outlet,owner,splitSession,ct)).Ticket!.BillIssued);
            // As the request pipeline does, so the activity log can name who undid it.
            ActingUser.Set(cashier);
            var undone=await billing.UndoSplitAsync(cashierScope,splitSession,new(Guid.NewGuid()),ct);
            Assert.Equal(BillingOutcome.Success,undone.Outcome);
            Assert.Equal(cashier,await Sql("SELECT actor_id FROM hospitality_private.audit_event WHERE outlet_id=@o AND action='bill.split_undone'",("o",outlet)));
            var restored=Assert.IsType<WaiterBillStatus>((await billing.CashierStatusAsync(cashierScope,splitSession,ct)).Data);
            Assert.Null(restored.SplitBills);
            Assert.Equal("issued",restored.Status);
            var parentId=restored.BillId!.Value;
            var naanItem=splitPreview.Lines.Single(l=>l.Line.ItemName=="Butter Naan").Line.OrderItemId;
            var dalItem=splitPreview.Lines.Single(l=>l.Line.ItemName=="Dal Makhani").Line.OrderItemId;
            var items=await billing.SplitSessionAsync(cashierScope,splitSession,new(Guid.NewGuid(),"item",2,BillId:parentId,Assignments:[new(naanItem,0,1),new(naanItem,1,1),new(dalItem,1,1)]),ct);
            Assert.True(items.Outcome==BillingOutcome.Created,$"item split {items.Outcome} {items.ErrorCode}");
            Assert.Equal(splitPreview.Totals.TotalMinor,items.Data!.Bills.Sum(b=>b.TotalMinor));
            var firstSplit=items.Data.Bills[0];
            var firstLedger=Assert.IsType<BillPaymentLedger>((await billing.LedgerAsync(scope,firstSplit.BillId,ct)).Data);
            var firstPay=await billing.SettleCashAsync(cashierScope,splitSession,new(firstSplit.BillId,firstLedger.Version,Guid.NewGuid(),firstSplit.TotalMinor,firstSplit.TotalMinor,Guid.NewGuid()),ct);
            Assert.True(firstPay.Outcome==BillingOutcome.Success,$"first split settle {firstPay.Outcome} {firstPay.ErrorCode}");
            Assert.Equal(0L,(long)(await Sql("SELECT count(*) FROM public.restaurant_orders WHERE session_id=@s AND status='completed'",("s",splitSession)))!);
            Assert.Equal("occupied",await Sql("SELECT status FROM public.live_dining_tables WHERE table_id=@t",("t",splitTable)));
            Assert.Equal("split_already_paid",(await billing.UndoSplitAsync(cashierScope,splitSession,new(Guid.NewGuid()),ct)).ErrorCode);
            var secondSplit=items.Data.Bills[1];
            var secondLedger=Assert.IsType<BillPaymentLedger>((await billing.LedgerAsync(scope,secondSplit.BillId,ct)).Data);
            var secondPay=await billing.SettleCashAsync(cashierScope,splitSession,new(secondSplit.BillId,secondLedger.Version,Guid.NewGuid(),secondSplit.TotalMinor,secondSplit.TotalMinor,Guid.NewGuid()),ct);
            Assert.True(secondPay.Outcome==BillingOutcome.Success,$"second split settle {secondPay.Outcome} {secondPay.ErrorCode}");
            Assert.Equal(0L,(long)(await Sql("SELECT count(*) FROM public.restaurant_orders WHERE session_id=@s AND status<>'completed'",("s",splitSession)))!);
            // Only the last split bill frees the table.
            Assert.Equal("available",await Sql("SELECT status FROM public.live_dining_tables WHERE table_id=@t",("t",splitTable)));

            // A visit where one KOT was cancelled in full is still billed for the rest. With two KOTs it is one open check at day close, not two.
            var mixTable=(Guid)(await Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(@o,@a,'M1',4) RETURNING id",("o",outlet),("a",area)))!;
            var today=DateOnly.FromDateTime(DateTime.UtcNow.AddMinutes(330));
            async Task<int> OpenChecks()=>(await new ShiftCloseRepository(config).ReadAsync(tenant,outlet,owner,today,null,ct)).Report!.OpenChecks;
            var openBefore=await OpenChecks();
            var mixSession=(await orders.OpenAndSendRoundAsync(tenant,outlet,waiter,mixTable,new(Guid.NewGuid(),[Line(naan,2)],null,false),ct)).Ticket!.SessionId;
            var second=(await tickets.SendRoundAsync(tenant,outlet,waiter,mixSession,new(Guid.NewGuid(),[Line(dal,1)],null,false),ct)).Ticket!;
            Assert.Equal(openBefore+1,await OpenChecks());
            var wrongDish=second.Rounds.SelectMany(r=>r.Lines).Single(l=>l.MenuItemId==dal).ItemId;
            Assert.Equal(201,(await tickets.CancelItemAsync(tenant,outlet,owner,wrongDish,new(Guid.NewGuid(),1,"wrong_item",null,"no_charge",null),ct)).StatusCode);
            var mixEstimate=await billing.CashierEstimateAsync(cashierScope,mixSession,ct);
            Assert.True(mixEstimate.Outcome==BillingOutcome.Success,$"estimate after a cancelled KOT {mixEstimate.Outcome} {mixEstimate.ErrorCode}");
            Assert.Equal(12600L,mixEstimate.Data!.ConfirmedPayableMinor);
            // Cancelling the last dish too leaves nothing to bill, so the table can simply be freed.
            var lastDish=second.Rounds.SelectMany(r=>r.Lines).Single(l=>l.MenuItemId==naan).ItemId;
            Assert.Equal(201,(await tickets.CancelItemAsync(tenant,outlet,owner,lastDish,new(Guid.NewGuid(),2,"changed_mind",null,"no_charge",null),ct)).StatusCode);
            Assert.Equal(openBefore,await OpenChecks());
            var emptied=(await dining.ReadAsync(tenant,outlet,owner,ct)).Single(x=>x.TableId==mixTable);
            Assert.Equal(204,(await dining.ChangeAsync(tenant,outlet,owner,mixTable,LiveTableAction.Close,emptied.Version,null,ct)).StatusCode);
            Assert.Equal(BillingOutcome.Success,(await billing.ReceiptAsync(scope,firstSplit.BillId,ct)).Outcome);
            Assert.Equal(BillingOutcome.Success,(await billing.ReceiptAsync(scope,secondSplit.BillId,ct)).Outcome);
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

    /// <summary>The table bill uses the tax rules saved in Billing setup, and a missing rule can be added while guests are seated.</summary>
    [OrderDisposableFact]
    public async Task TableBillUsesTheTaxRulesSavedForTheOutlet()
    {
        var connection = Environment.GetEnvironmentVariable("HOS_ORDER_TEST_CONNECTION")
            ?? throw new InvalidOperationException("Set disposable test connection.");
        var tenant = Guid.Parse(Environment.GetEnvironmentVariable("HOS_ORDER_TEST_TENANT")!);
        var owner = Guid.Parse(Environment.GetEnvironmentVariable("HOS_ORDER_TEST_OWNER")!);
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
            { ["ConnectionStrings:DefaultConnection"] = AppLogin.For(connection) }).Build();
        IDiningTicketRepository tickets = new OrderRepository(config);
        var dining = new LiveDiningRepository(config);
        var kot = new KotRepository(config);
        var billing = new BillingRepository(config);
        var taxRules = new OutletTaxPolicyRepository(config);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(60));
        var ct = timeout.Token;
        await using var db = new NpgsqlConnection(connection);
        await db.OpenAsync(ct);
        async Task<object?> Sql(string sql, params (string, object)[] args)
        {
            await using var cmd = new NpgsqlCommand(sql, db);
            foreach (var (name, value) in args) cmd.Parameters.AddWithValue(name, value);
            return await cmd.ExecuteScalarAsync(ct);
        }
        Assert.Equal("YES", await Sql("SELECT current_setting('hospitalityos.disposable',true)"));
        Guid outlet = Guid.NewGuid(), category = Guid.NewGuid(), station = Guid.NewGuid(), naan = Guid.NewGuid(), beer = Guid.NewGuid();
        var scope = new BillingScope(tenant, outlet, owner);
        await Sql("INSERT INTO public.outlets(id,tenant_id,name,address) VALUES(@o,@t,'Tax rule fixture','1 Test Road')", ("o", outlet), ("t", tenant));
        var area = (Guid)(await Sql("INSERT INTO public.dining_areas(outlet_id,name) VALUES(@o,'Main') RETURNING id", ("o", outlet)))!;
        var table = (Guid)(await Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(@o,@a,'T1',4) RETURNING id", ("o", outlet), ("a", area)))!;
        await Sql("INSERT INTO public.menu_categories(id,tenant_id,name,slug) VALUES(@c,@t,'Tax rules',@slug)", ("c", category), ("t", tenant), ("slug", category.ToString()));
        await Sql("INSERT INTO public.kitchen_stations(id,tenant_id,outlet_id,name) VALUES(@s,@t,@o,'Bar')", ("s", station), ("t", tenant), ("o", outlet));
        await Sql("INSERT INTO public.menu_items(id,tenant_id,category_id,station_id,name,base_price,tax_category) VALUES(@naan,@t,@c,@s,'Naan',100,'food'),(@beer,@t,@c,@s,'Beer',200,'alcohol')",
            ("naan", naan), ("beer", beer), ("t", tenant), ("c", category), ("s", station));
        try
        {
            // The server settings only know food at 5%.
            var policy = $"Billing:Policies:{tenant:D}:{outlet:D}:";
            foreach (var (key, value) in new[] { ("Approved", "true"), ("TableBillEnabled", "true"), ("Categories:food:Treatment", "IntraState"),
                ("Categories:food:PriceMode", "Exclusive"), ("Categories:food:CgstBps", "250"), ("Categories:food:SgstBps", "250"), ("Categories:food:IgstBps", "0") })
                config[policy + key] = value;
            Assert.Equal(204, (await dining.ChangeAsync(tenant, outlet, owner, table, LiveTableAction.Open, 0, 2, ct)).StatusCode);
            var session = (await dining.ReadAsync(tenant, outlet, owner, ct)).Single(x => x.TableId == table).SessionId!.Value;
            Task<SendRoundResult> Send(Guid dish) =>
                tickets.SendRoundAsync(tenant, outlet, owner, session, new(Guid.NewGuid(), [new(Guid.NewGuid(), dish, null, [], 1, null)], null, false), ct);
            async Task<long?> Payable() => (await billing.CashierEstimateAsync(scope, session, ct)).Data?.ConfirmedPayableMinor;
            async Task<Guid[]?> OutletsWithoutRule(string name) =>
                (await taxRules.GetMenuCategoriesAsync(tenant, ct)).SingleOrDefault(x => x.Name == name)?.OutletsWithoutRule.ToArray();

            Assert.Equal(201, (await Send(naan)).StatusCode);
            Assert.Equal(10500L, await Payable());
            Assert.DoesNotContain(outlet, (await OutletsWithoutRule("food"))!);
            Assert.Contains(outlet, (await OutletsWithoutRule("alcohol"))!);

            // A dish whose tax category has no rule blocks the bill, and the menu can tell beforehand.
            Assert.Equal(201, (await Send(beer)).StatusCode);
            Assert.Equal(BillingOutcome.Unavailable, (await billing.CashierEstimateAsync(scope, session, ct)).Outcome);

            // Saving rules in Billing setup is enough to bill the table, without changing the server settings.
            Task Save(params SaveOutletTaxPolicyItem[] items) => taxRules.SaveAsync(tenant, outlet, owner, new(items), ct);
            await Save(new("food", "intra_state", "exclusive", 900, 900, 0, true), new("alcohol", "exempt", "exclusive", 0, 0, 0, true));
            Assert.Equal(11800L + 20000L, await Payable());
            Assert.DoesNotContain(outlet, (await OutletsWithoutRule("alcohol"))!);

            // A saved rule that is not approved does not count, and the server settings do not fill the gap.
            await Save(new("food", "intra_state", "exclusive", 900, 900, 0, false), new("alcohol", "exempt", "exclusive", 0, 0, 0, true));
            Assert.Equal(BillingOutcome.Unavailable, (await billing.CashierEstimateAsync(scope, session, ct)).Outcome);
            Assert.Contains(outlet, (await OutletsWithoutRule("food"))!);

            // With saved rules the bill takes the seller's name and address from the restaurant's own details.
            await Save(new("food", "intra_state", "exclusive", 900, 900, 0, true), new("alcohol", "exempt", "exclusive", 0, 0, 0, true));
            foreach (var kitchenTicket in (await tickets.TicketAsync(tenant, outlet, owner, session, ct)).Ticket!.Rounds.SelectMany(r => r.KitchenTickets))
            {
                var version = kitchenTicket.Version;
                foreach (var step in new[] { "start", "ready", "serve" })
                    Assert.Equal(200, (await kot.TransitionAsync(tenant, outlet, owner, kitchenTicket.Id, version++, step, ct)).StatusCode);
            }
            var estimate = Assert.IsType<SessionEstimate>((await billing.CashierEstimateAsync(scope, session, ct)).Data);
            var request = Assert.IsType<BillRequestReceipt>((await billing.CashierRequestAsync(scope, session, new(Guid.NewGuid(), estimate.Revision), ct)).Data);
            var preview = await billing.PreviewSessionAsync(scope, session, new(request.RequestId, estimate.Revision), ct);
            Assert.Equal((BillingOutcome.Success, 31800L), (preview.Outcome, preview.Data!.Totals.TotalMinor));
        }
        finally
        {
            // The tenant's menu is shared with the other fixtures; the outlet's own rows are left for the disposable database.
            await Sql("UPDATE public.menu_items SET archived_at=now() WHERE category_id=@c", ("c", category));
        }
    }

    /// <summary>Shift close against a disposable database: IST business dates, settled items, empty days, and cash variance.</summary>
    [OrderDisposableFact]
    public async Task LoadsPaidDaysEmptyDaysAndCashVarianceWithoutThrowing()
    {
        var connection = Environment.GetEnvironmentVariable("HOS_ORDER_TEST_CONNECTION")
            ?? throw new InvalidOperationException("Set disposable test connection.");
        var tenant = Guid.Parse(Environment.GetEnvironmentVariable("HOS_ORDER_TEST_TENANT")!);
        var owner = Guid.Parse(Environment.GetEnvironmentVariable("HOS_ORDER_TEST_OWNER")!);
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["ConnectionStrings:DefaultConnection"] = AppLogin.For(connection)
        }).Build();
        var reports = new ShiftCloseRepository(config);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(60));
        var ct = timeout.Token;
        await using var db = new NpgsqlConnection(connection);
        await db.OpenAsync(ct);

        async Task<object?> Sql(string sql, params (string, object)[] args)
        {
            await using var cmd = new NpgsqlCommand(sql, db);
            foreach (var (name, value) in args) cmd.Parameters.AddWithValue(name, value);
            return await cmd.ExecuteScalarAsync(ct);
        }

        Assert.Equal("YES", await Sql("SELECT current_setting('hospitalityos.disposable',true)"));
        var outlet = Guid.NewGuid();
        var area = Guid.NewGuid();
        var table = Guid.NewGuid();
        var session = Guid.NewGuid();
        var order = Guid.NewGuid();
        var item = Guid.NewGuid();
        var bill = Guid.NewGuid();
        var paymentOp = Guid.NewGuid();
        var paidDay = new DateOnly(2026, 12, 22);
        var emptyDay = new DateOnly(2026, 12, 21);

        await Sql("INSERT INTO public.outlets(id,tenant_id,name) VALUES(@o,@t,'Shift close fixture')", ("o", outlet), ("t", tenant));
        await Sql("INSERT INTO public.dining_areas(id,outlet_id,name) VALUES(@a,@o,'Hall')", ("a", area), ("o", outlet));
        await Sql("INSERT INTO public.dining_tables(id,outlet_id,area_id,label,seats) VALUES(@d,@o,@a,'S1',4)", ("d", table), ("o", outlet), ("a", area));
        await Sql("INSERT INTO public.live_dining_tables(table_id,tenant_id,outlet_id,status) VALUES(@d,@t,@o,'occupied')", ("d", table), ("t", tenant), ("o", outlet));
        await Sql("INSERT INTO public.dining_sessions(id,tenant_id,outlet_id,table_id,guest_count,opened_by) VALUES(@s,@t,@o,@d,2,@u)",
            ("s", session), ("t", tenant), ("o", outlet), ("d", table), ("u", owner));
        await Sql("INSERT INTO public.dining_session_table_assignments(session_id,table_id,tenant_id,outlet_id,assigned_by) VALUES(@s,@d,@t,@o,@u)",
            ("s", session), ("d", table), ("t", tenant), ("o", outlet), ("u", owner));
        await Sql("INSERT INTO public.restaurant_orders(id,tenant_id,outlet_id,session_id,status,created_by) VALUES(@r,@t,@o,@s,'confirmed',@u)",
            ("r", order), ("t", tenant), ("o", outlet), ("s", session), ("u", owner));
        await Sql("""
            INSERT INTO public.restaurant_order_items(id,order_id,tenant_id,outlet_id,menu_item_id,item_name,tax_category,unit_price,quantity)
            VALUES(@i,@r,@t,@o,@m,'Tea','exempt',1.00,1)
            """, ("i", item), ("r", order), ("t", tenant), ("o", outlet), ("m", Guid.NewGuid()));

        await using (var tx = await db.BeginTransactionAsync(ct))
        {
            async Task Exec(string sql, params (string, object)[] args)
            {
                await using var cmd = new NpgsqlCommand(sql, db, tx);
                foreach (var (name, value) in args) cmd.Parameters.AddWithValue(name, value);
                await cmd.ExecuteNonQueryAsync(ct);
            }

            await Exec("""
                INSERT INTO public.restaurant_bills(id,tenant_id,outlet_id,order_id,order_version,currency,bill_number,operation_id,request_hash,calculation_version,policy_snapshot,receipt_snapshot,subtotal_minor,discount_minor,service_minor,taxable_minor,tax_minor,rounding_minor,total_minor,status,version,issued_by,issued_at)
                VALUES(@b,@t,@o,@r,0,'INR',@n,@op,repeat('a',64),'legacy','{}','{}',100,0,0,100,0,0,100,'paid',1,@u,timestamptz '2026-12-22 12:00:00+05:30')
                """, ("b", bill), ("t", tenant), ("o", outlet), ("r", order), ("n", "SHIFT-" + bill.ToString("N")[..8]), ("op", Guid.NewGuid()), ("u", owner));
            await Exec("""
                INSERT INTO public.restaurant_bill_lines(bill_id,order_id,order_item_id,tenant_id,outlet_id,item_name,modifiers,quantity,unit_minor,modifier_minor,gross_minor,item_discount_minor,bill_discount_minor,bill_discount_eligible,service_minor,taxable_minor,tax_minor,total_minor,price_mode,treatment)
                VALUES(@b,@r,@i,@t,@o,'Tea','[]',1,100,0,100,0,0,true,0,100,0,100,'exclusive','exempt')
                """, ("b", bill), ("r", order), ("i", item), ("t", tenant), ("o", outlet));
            await Exec("""
                INSERT INTO public.restaurant_bill_events(bill_id,tenant_id,outlet_id,version,event_type,actor_id,operation_id)
                VALUES(@b,@t,@o,1,'payment_recorded',@u,@op)
                """, ("b", bill), ("t", tenant), ("o", outlet), ("u", owner), ("op", paymentOp));
            // Shift close groups tenders by payment time. Do not default to the CI runner's current day.
            await Exec("""
                INSERT INTO public.restaurant_bill_payments(bill_id,tenant_id,outlet_id,operation_id,request_hash,method,amount_minor,recorded_by,cash_tendered_minor,cash_change_minor,resulting_bill_version,remaining_minor,recorded_at)
                VALUES(@b,@t,@o,@op,repeat('b',64),'cash',100,@u,100,0,1,0,timestamptz '2026-12-22 12:05:00+05:30')
                """, ("b", bill), ("t", tenant), ("o", outlet), ("op", paymentOp), ("u", owner));
            await Exec("UPDATE public.restaurant_orders SET status='completed',version=1 WHERE id=@r", ("r", order));
            await tx.CommitAsync(ct);
        }

        var paid = await reports.ReadAsync(tenant, outlet, owner, paidDay, null, ct);
        Assert.Equal(200, paid.StatusCode);
        Assert.NotNull(paid.Report);
        Assert.Equal(100, paid.Report!.TenderTotalMinor);
        Assert.Equal(100, paid.Report.CashExpectedMinor);
        Assert.Contains(paid.Report.Items, row => row.Name == "Tea" && row.Quantity == 1 && row.TotalMinor == 100);
        Assert.Contains(paid.Report.Tenders, row => row.Method == "cash" && row.AmountMinor == 100 && row.Count == 1);

        var counted = await reports.ReadAsync(tenant, outlet, owner, paidDay, 150, ct);
        Assert.Equal(200, counted.StatusCode);
        Assert.Equal(150, counted.Report!.CashCountedMinor);
        Assert.Equal(50, counted.Report.CashVarianceMinor);

        var empty = await reports.ReadAsync(tenant, outlet, owner, emptyDay, null, ct);
        Assert.Equal(200, empty.StatusCode);
        Assert.Empty(empty.Report!.Items);
        Assert.Equal(0, empty.Report.TenderTotalMinor);

        var today = DateOnly.FromDateTime(DateTime.UtcNow.AddMinutes(330));
        var current = await reports.ReadAsync(tenant, outlet, owner, today, 0, ct);
        Assert.Equal(200, current.StatusCode);
        Assert.NotNull(current.Report);

        var denied = await reports.ReadAsync(tenant, outlet, Guid.NewGuid(), paidDay, null, ct);
        Assert.Equal(403, denied.StatusCode);
        Assert.Equal("outlet_access_denied", denied.ErrorCode);
        Assert.Equal("You don't have access to this outlet's close.", denied.Error);
    }
}
