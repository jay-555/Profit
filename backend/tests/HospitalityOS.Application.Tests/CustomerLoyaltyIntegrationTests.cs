using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Application.Abstractions.Reports;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

/// <summary>Loyalty points against a disposable database with customer_loyalty.sql applied: earning, due, refunds, app orders, using points, splits and erasure.</summary>
[Collection(TenantBillSettings.Collection)]
public sealed class CustomerLoyaltyIntegrationTests
{
    [OrderDisposableFact]
    public async Task SettledBillsEarnPointsOnceAndRefundsTakeThemBack()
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
        var kot=new KotRepository(config);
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
        var naan=Guid.NewGuid();var cashier=Guid.NewGuid();var waiter=Guid.NewGuid();var cook=Guid.NewGuid();var manager=Guid.NewGuid();var viewer=Guid.NewGuid();
        var customers=new CustomerRepository(config);
        var scope=new BillingScope(tenant,outlet,owner);
        // Unique per run so repeated runs on one database do not share customers.
        var run=Random.Shared.Next(10000000,99999999);
        var first=$"91{run}";
        try{
            await Sql("INSERT INTO public.outlets(id,tenant_id,name) VALUES(@o,@t,'Loyalty fixture')",("o",outlet),("t",tenant));
            foreach(var (user,role) in new[]{(cashier,"cashier"),(waiter,"waiter"),(cook,"kitchen_staff"),(manager,"manager"),(viewer,"viewer")}){
                await Sql("INSERT INTO auth.users(id,email) VALUES(@u,@e)",("u",user),("e",user+"@example.invalid"));
                var member=(Guid)(await Sql("INSERT INTO public.tenant_members(tenant_id,user_id,role) VALUES(@t,@u,@r) RETURNING id",("t",tenant),("u",user),("r",role)))!;
                await Sql("INSERT INTO public.staff_outlet_assignments(tenant_id,member_id,outlet_id) VALUES(@t,@m,@o)",("t",tenant),("m",member),("o",outlet));
            }
            var area=(Guid)(await Sql("INSERT INTO public.dining_areas(outlet_id,name) VALUES(@o,'Main') RETURNING id",("o",outlet)))!;
            await Sql("INSERT INTO public.menu_categories(id,tenant_id,name,slug) VALUES(@c,@t,'Loyalty',@slug)",("c",category),("t",tenant),("slug",category.ToString()));
            await Sql("INSERT INTO public.kitchen_stations(id,tenant_id,outlet_id,name) VALUES(@a,@t,@o,'Tandoor')",("a",hot),("t",tenant),("o",outlet));
            await Sql("INSERT INTO public.menu_items(id,tenant_id,category_id,station_id,name,base_price) VALUES(@naan,@t,@c,@hot,'Butter Naan',60)",
                ("naan",naan),("t",tenant),("c",category),("hot",hot));
            var taxCategory=(string)(await Sql("SELECT tax_category FROM public.menu_items WHERE id=@m",("m",naan)))!;
            var policy=$"Billing:Policies:{tenant:D}:{outlet:D}:";
            config[policy+"Approved"]="true";config[policy+"TableBillEnabled"]="true";
            config[policy+"Receipt:Approved"]="true";config[policy+"Receipt:Series"]="CLP";config[policy+"Receipt:SellerLegalName"]="Test seller";
            config[policy+"Receipt:SellerAddress"]="Test address";config[policy+"Receipt:Gstin"]="TESTGSTIN";
            config[policy+"Categories:"+taxCategory+":Treatment"]="IntraState";config[policy+"Categories:"+taxCategory+":PriceMode"]="Exclusive";
            config[policy+"Categories:"+taxCategory+":CgstBps"]="250";config[policy+"Categories:"+taxCategory+":SgstBps"]="250";config[policy+"Categories:"+taxCategory+":IgstBps"]="0";

            var rules=new LoyaltyRulesRepository(config);
            var corrections=new FinancialCorrectionRepository(config);
            var cashierScope=scope with {ActorId=cashier};
            Guid? customer=null;
            var tables=0;
            // Ten naan at Rs 60 with 5% GST: Rs 600 before GST, Rs 630 to pay.
            async Task<(Guid Session,Guid Request,string Revision)> Served(string? channel=null){
                var table=(Guid)(await Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(@o,@a,@l,4) RETURNING id",("o",outlet),("a",area),("l",$"L{++tables}")))!;
                Assert.Equal(204,(await dining.ChangeAsync(tenant,outlet,owner,table,LiveTableAction.Open,0,2,ct)).StatusCode);
                var session=(await dining.ReadAsync(tenant,outlet,owner,ct)).Single(x=>x.TableId==table).SessionId!.Value;
                Assert.Equal(201,(await tickets.SendRoundAsync(tenant,outlet,waiter,session,new(Guid.NewGuid(),[new(Guid.NewGuid(),naan,null,[],10,null)],null,false),ct)).StatusCode);
                Assert.Equal(204,(await dining.AttachCustomerAsync(tenant,outlet,waiter,session,new(first,"Meera"),ct)).StatusCode);
                customer??=(Guid)(await Sql("SELECT id FROM public.restaurant_customers WHERE tenant_id=@t AND phone=@p",("t",tenant),("p","+91"+first)))!;
                if(channel is not null)await Sql("UPDATE public.dining_sessions SET channel=@c WHERE id=@s",("c",channel),("s",session));
                foreach(var kitchenTicket in (await tickets.TicketAsync(tenant,outlet,owner,session,ct)).Ticket!.Rounds.SelectMany(r=>r.KitchenTickets)){
                    var version=kitchenTicket.Version;
                    foreach(var step in new[]{"start","ready","serve"})
                        Assert.Equal(200,(await kot.TransitionAsync(tenant,outlet,owner,kitchenTicket.Id,version++,step,ct)).StatusCode);
                }
                var estimate=(await billing.CashierEstimateAsync(cashierScope,session,ct)).Data!;
                var request=(await billing.CashierRequestAsync(cashierScope,session,new(Guid.NewGuid(),estimate.Revision),ct)).Data!;
                return (session,request.RequestId,estimate.Revision);
            }
            Task<BillingResult<SessionInvoice>> Preview((Guid Session,Guid Request,string Revision) visit,long? points=null,string? coupon=null)
                =>billing.PreviewSessionAsync(cashierScope,visit.Session,new(visit.Request,visit.Revision,CouponCode:coupon,RedeemPoints:points),ct);
            async Task<(Guid Session,Guid Bill)> Billed(string? channel=null){
                var visit=await Served(channel);
                var preview=(await Preview(visit)).Data!;
                Assert.Equal((60000L,63000L),(preview.Totals.TaxableMinor,preview.Totals.TotalMinor));
                if(channel is not null)Assert.Null(preview.PointsOffer);
                return (visit.Session,(await billing.IssueSessionAsync(cashierScope,visit.Session,new(visit.Request,Guid.NewGuid(),preview.PreviewFingerprint),ct)).Data!.BillId!.Value);
            }
            async Task<SessionCashSettleRequest> Settle(Guid session,Guid bill,long total=63000,long due=0){
                var request=new SessionCashSettleRequest(bill,0,Guid.NewGuid(),total-due,total-due,Guid.NewGuid(),DueMinor:due,DueOperationId:due>0?Guid.NewGuid():null);
                var done=await billing.SettleCashAsync(cashierScope,session,request,ct);
                Assert.True(done.Outcome==BillingOutcome.Success,$"settle {done.Outcome} {done.ErrorCode}");
                return request;
            }
            async Task<CustomerPointsPage> Points()=>Assert.IsType<CustomerPointsPage>((await customers.PointsAsync(tenant,outlet,manager,customer!.Value,0,100,ct)).Data);
            async Task Refund(Guid bill,long amount){
                var payment=(Guid)(await Sql("SELECT id FROM public.restaurant_bill_payments WHERE bill_id=@b AND method='cash'",("b",bill)))!;
                var asked=await corrections.RequestAsync(tenant,outlet,cashier,bill,"refund","Cold food",amount,null,payment,Guid.NewGuid(),ct);
                Assert.Equal(201,asked.StatusCode);
                // Approving twice changes points once.
                Assert.Equal(200,(await corrections.ApproveAsync(tenant,outlet,owner,asked.Record!.Id,ct)).StatusCode);
                var after=(await Points()).Balance;
                Assert.Equal(200,(await corrections.ApproveAsync(tenant,outlet,owner,asked.Record.Id,ct)).StatusCode);
                Assert.Equal(after,(await Points()).Balance);
            }

            // Off by default: a settled bill gives nothing.
            Assert.Equal(new LoyaltyRules(false,5000),await rules.GetAsync(tenant,ct));
            var off=await Billed();
            await Settle(off.Session,off.Bill);
            var none=await Points();
            Assert.Equal((true,false,0L,0),(none.Ready,none.Enabled,none.Balance,none.Entries.Count));

            // On: Rs 210 of the bill is left due, so two thirds of Rs 600 earns. A repeated settlement adds nothing.
            Assert.Equal(new LoyaltyRules(true,5000),await rules.SaveAsync(tenant,owner,new(true,5000),ct));
            var part=await Billed();
            Assert.Equal(0L,(await Points()).Balance);
            var paid=await Settle(part.Session,part.Bill,due:21000);
            Assert.Equal(BillingOutcome.Success,(await billing.SettleCashAsync(cashierScope,part.Session,paid,ct)).Outcome);
            var earned=await Points();
            Assert.Equal((8L,1),(earned.Balance,earned.Entries.Count));
            Assert.Equal(("earned",8L,"Loyalty fixture"),(earned.Entries[0].Kind,earned.Entries[0].Points,earned.Entries[0].OutletName));

            // A refund takes points back at the rate they were earned, even after the owner changes the rate.
            await rules.SaveAsync(tenant,owner,new(true,10000),ct);
            await Refund(part.Bill,10500);
            Assert.Equal((6L,"taken_back",-2L),((await Points()) is {} p?(p.Balance,p.Entries[0].Kind,p.Entries[0].Points):default));
            // Refunding a bill from before points were on takes nothing.
            await Refund(off.Bill,63000);
            Assert.Equal(6L,(await Points()).Balance);
            await rules.SaveAsync(tenant,owner,new(true,5000),ct);

            // Swiggy and Zomato orders earn nothing.
            var app=await Billed("swiggy");
            await Settle(app.Session,app.Bill);
            Assert.Equal(6L,(await Points()).Balance);

            // Each part of a split bill earns when it is settled.
            var whole=await Billed();
            var split=await billing.SplitSessionAsync(cashierScope,whole.Session,new(Guid.NewGuid(),"equal",2,BillId:whole.Bill),ct);
            Assert.Equal(BillingOutcome.Created,split.Outcome);
            foreach(var bill in split.Data!.Bills)await Settle(whole.Session,bill.BillId,bill.TotalMinor);
            Assert.Equal(18L,(await Points()).Balance);

            // Using points: each is worth Rs 10 here, at least 5 at a time and at most half the bill.
            await rules.SaveAsync(tenant,owner,new(true,5000,1000,5,5000),ct);
            Assert.Equal(new LoyaltyRules(true,5000,1000,5,5000),await rules.GetAsync(tenant,ct));
            var visitA=await Served();var visitB=await Served();
            Assert.Equal(new PointsOffer(18,18,18000,5),(await Preview(visitA)).Data!.PointsOffer);
            foreach(var refused in new long[]{-5,0,4,19})Assert.Equal("points_changed",(await Preview(visitA,refused)).ErrorCode);
            Assert.Equal("one_discount_only",(await Preview(visitA,18,"SAVE10")).ErrorCode);
            var previewA=(await Preview(visitA,18)).Data!;var previewB=(await Preview(visitB,18)).Data!;
            Assert.Equal((18L,18000L,42000L,44100L),(previewA.PointsUsed!.Value,previewA.Totals.DiscountMinor,previewA.Totals.TaxableMinor,previewA.Totals.TotalMinor));
            // Previewing takes nothing. Issuing waits while another till holds the customer, then takes the points once.
            Assert.Equal(18L,(await Points()).Balance);
            var issueA=new SessionIssueRequest(visitA.Request,Guid.NewGuid(),previewA.PreviewFingerprint,RedeemPoints:18);
            BillingResult<SessionInvoice> issuedA;
            await using(var other=new NpgsqlConnection(connection)){
                await other.OpenAsync(ct);
                await using var hold=await other.BeginTransactionAsync(ct);
                await using(var lockCustomer=new NpgsqlCommand("SELECT 1 FROM public.restaurant_customers WHERE id=@c FOR NO KEY UPDATE",other,hold)){
                    lockCustomer.Parameters.AddWithValue("c",customer!.Value);await lockCustomer.ExecuteScalarAsync(ct);
                }
                var waiting=billing.IssueSessionAsync(cashierScope,visitA.Session,issueA,ct);
                await Task.Delay(400,ct);
                Assert.False(waiting.IsCompleted);
                await hold.RollbackAsync(ct);
                issuedA=await waiting;
            }
            Assert.Equal(BillingOutcome.Created,issuedA.Outcome);
            Assert.Equal(issuedA.Data!.BillId,(await billing.IssueSessionAsync(cashierScope,visitA.Session,issueA,ct)).Data!.BillId);
            Assert.Equal((0L,"used",-18L),((await Points()) is {} u?(u.Balance,u.Entries[0].Kind,u.Entries[0].Points):default));
            // The second table previewed the same points: they are gone, so its bill is not issued.
            Assert.Equal("points_changed",(await billing.IssueSessionAsync(cashierScope,visitB.Session,new(visitB.Request,Guid.NewGuid(),previewB.PreviewFingerprint,RedeemPoints:18),ct)).ErrorCode);
            Assert.Equal(new PointsOffer(0,0,0,5),(await Preview(visitB)).Data!.PointsOffer);
            // The bill names the points used, and what it will earn, then has earned.
            var billA=issuedA.Data.BillId!.Value;
            async Task<BillReceipt> Printed(Guid bill)=>Assert.IsType<BillReceipt>((await billing.ReceiptAsync(cashierScope,bill,ct)).Data);
            Assert.Equal((18L,8L),((await Printed(billA)) is {} b?(b.Bill.PointsUsed!.Value,b.PointsEarned):default));
            await Settle(visitA.Session,billA,44100);
            Assert.Equal((8L,8L),((await Points()).Balance,(await Printed(billA)).PointsEarned));
            // Half refunded: 4 of the 8 earned go back, and 9 of the 18 used return. The rest follows with the other half.
            await Refund(billA,22050);
            Assert.Equal((13L,4L),((await Points()).Balance,(await Printed(billA)).PointsEarned));
            await Refund(billA,22050);
            Assert.Equal(18L,(await Points()).Balance);

            // Splitting shares the used points between the bills. Refunding one bill returns only its share.
            var partial=(await Preview(visitB,10)).Data!;
            var billB=(await billing.IssueSessionAsync(cashierScope,visitB.Session,new(visitB.Request,Guid.NewGuid(),partial.PreviewFingerprint,RedeemPoints:10),ct)).Data!.BillId!.Value;
            var halves=(await billing.SplitSessionAsync(cashierScope,visitB.Session,new(Guid.NewGuid(),"equal",2,BillId:billB),ct)).Data!.Bills;
            foreach(var half in halves){
                Assert.Equal(5L,(await Printed(half.BillId)).Bill.PointsUsed);
                await Settle(visitB.Session,half.BillId,half.TotalMinor);
            }
            Assert.Equal(18L,(await Points()).Balance);
            await Refund(halves[0].BillId,halves[0].TotalMinor);
            Assert.Equal(["returned","taken_back"],(await Points()).Entries.Take(2).Select(e=>e.Kind).Order());
            Assert.Equal(18L,(await Points()).Balance);
            var today=DateOnly.FromDateTime(DateTime.UtcNow.AddHours(5.5));
            var report=Assert.IsType<SalesReport>((await new SalesReportsRepository(config).ReadAsync(tenant,outlet,owner,today,today,ct)).Report);
            Assert.Equal((3,28000L,28000L),(report.PointsDiscountCount,report.PointsDiscountMinor,report.DiscountMinor));

            foreach(var seated in (await dining.ReadAsync(tenant,outlet,owner,ct)).Where(x=>x.SessionId is not null))
                Assert.Equal(204,(await dining.ChangeAsync(tenant,outlet,owner,seated.TableId,LiveTableAction.Close,seated.Version,null,ct)).StatusCode);
            // Erasing the customer clears the balance, and a later refund on their bill adds no entry.
            var profile=(await customers.ProfileAsync(tenant,outlet,owner,customer!.Value,ct)).Data!;
            Assert.Equal(200,(await customers.EraseAsync(tenant,outlet,owner,customer.Value,new(profile.Version),ct)).StatusCode);
            var erased=await Points();
            Assert.Equal((0L,"erased",-18L),(erased.Balance,erased.Entries[0].Kind,erased.Entries[0].Points));
            await Refund(part.Bill,10500);
            Assert.Equal(erased.Entries.Count,(await Points()).Entries.Count);
            Assert.Equal(404,(await customers.PointsAsync(tenant,outlet,owner,Guid.NewGuid(),0,20,ct)).StatusCode);
        }finally{
            // The tenant is shared by every fixture, so points go back to off.
            await Sql("UPDATE public.tenants SET loyalty_enabled=false,loyalty_spend_per_point_minor=5000,loyalty_point_value_minor=100,loyalty_min_redeem_points=50,loyalty_max_redeem_bps=5000 WHERE id=@t",("t",tenant));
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
