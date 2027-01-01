using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Abstractions.Reports;
using HospitalityOS.Application.Billing;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

/// <summary>Tag discounts against a disposable database with customer_tag_discounts.sql applied: setup, preview, issue, receipt and report.</summary>
[Collection(TenantBillSettings.Collection)]
public sealed class CustomerTagDiscountIntegrationTests
{
    [OrderDisposableFact]
    public async Task TaggedCustomerGetsTheirBestDiscountAndItIsCheckedAgainAtIssue()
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
        var first=$"92{run}";
        try{
            await Sql("INSERT INTO public.outlets(id,tenant_id,name) VALUES(@o,@t,'Tag discount fixture')",("o",outlet),("t",tenant));
            foreach(var (user,role) in new[]{(cashier,"cashier"),(waiter,"waiter"),(cook,"kitchen_staff"),(manager,"manager"),(viewer,"viewer")}){
                await Sql("INSERT INTO auth.users(id,email) VALUES(@u,@e)",("u",user),("e",user+"@example.invalid"));
                var member=(Guid)(await Sql("INSERT INTO public.tenant_members(tenant_id,user_id,role) VALUES(@t,@u,@r) RETURNING id",("t",tenant),("u",user),("r",role)))!;
                await Sql("INSERT INTO public.staff_outlet_assignments(tenant_id,member_id,outlet_id) VALUES(@t,@m,@o)",("t",tenant),("m",member),("o",outlet));
            }
            var area=(Guid)(await Sql("INSERT INTO public.dining_areas(outlet_id,name) VALUES(@o,'Main') RETURNING id",("o",outlet)))!;
            var table=(Guid)(await Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(@o,@a,'D1',4) RETURNING id",("o",outlet),("a",area)))!;
            await Sql("INSERT INTO public.menu_categories(id,tenant_id,name,slug) VALUES(@c,@t,'Tag discount',@slug)",("c",category),("t",tenant),("slug",category.ToString()));
            await Sql("INSERT INTO public.kitchen_stations(id,tenant_id,outlet_id,name) VALUES(@a,@t,@o,'Tandoor')",("a",hot),("t",tenant),("o",outlet));
            await Sql("INSERT INTO public.menu_items(id,tenant_id,category_id,station_id,name,base_price) VALUES(@naan,@t,@c,@hot,'Butter Naan',60)",
                ("naan",naan),("t",tenant),("c",category),("hot",hot));
            var taxCategory=(string)(await Sql("SELECT tax_category FROM public.menu_items WHERE id=@m",("m",naan)))!;
            var policy=$"Billing:Policies:{tenant:D}:{outlet:D}:";
            config[policy+"Approved"]="true";config[policy+"TableBillEnabled"]="true";
            config[policy+"Receipt:Approved"]="true";config[policy+"Receipt:Series"]="CTD";config[policy+"Receipt:SellerLegalName"]="Test seller";
            config[policy+"Receipt:SellerAddress"]="Test address";config[policy+"Receipt:Gstin"]="TESTGSTIN";
            config[policy+"Categories:"+taxCategory+":Treatment"]="IntraState";config[policy+"Categories:"+taxCategory+":PriceMode"]="Exclusive";
            config[policy+"Categories:"+taxCategory+":CgstBps"]="250";config[policy+"Categories:"+taxCategory+":SgstBps"]="250";config[policy+"Categories:"+taxCategory+":IgstBps"]="0";

            Assert.Equal(204,(await dining.ChangeAsync(tenant,outlet,owner,table,LiveTableAction.Open,0,2,ct)).StatusCode);
            var session=(await dining.ReadAsync(tenant,outlet,owner,ct)).Single(x=>x.TableId==table).SessionId!.Value;
            Assert.Equal(201,(await tickets.SendRoundAsync(tenant,outlet,waiter,session,new(Guid.NewGuid(),[new(Guid.NewGuid(),naan,null,[],3,null)],null,false),ct)).StatusCode);
            Assert.Equal(204,(await dining.AttachCustomerAsync(tenant,outlet,waiter,session,new(first,"Meera"),ct)).StatusCode);
            var customer=(Guid)(await Sql("SELECT id FROM public.restaurant_customers WHERE tenant_id=@t AND phone=@p",("t",tenant),("p","+91"+first)))!;
            // Three tags: 10% off, Rs 25 off, and one that needs a bigger bill. The subtotal is 3 x Rs 60 = Rs 180.
            async Task<CustomerTagRow> Tag(string name)=>Assert.IsType<CustomerTagRow>((await customers.CreateTagAsync(tenant,outlet,manager,new($"{name} {run}","vip"),ct)).Data);
            var ten=await Tag("Ten");var flat=await Tag("Flat");var big=await Tag("Big");
            await Assert.ThrowsAsync<LiveDiningAccessException>(()=>customers.SetTagDiscountAsync(tenant,outlet,manager,ten.Id,new("percentage",1000),ct));
            Assert.Equal(400,(await customers.SetTagDiscountAsync(tenant,outlet,owner,ten.Id,new("percentage",10001),ct)).StatusCode);
            Assert.Equal(404,(await customers.SetTagDiscountAsync(tenant,outlet,owner,Guid.NewGuid(),new("percentage",1000),ct)).StatusCode);
            var saved=Assert.IsType<CustomerTagRow>((await customers.SetTagDiscountAsync(tenant,outlet,owner,ten.Id,new("percentage",1000),ct)).Data);
            Assert.Equal((new CustomerTagDiscount("percentage",1000),true),(saved.Discount,saved.DiscountsReady));
            Assert.Equal(200,(await customers.SetTagDiscountAsync(tenant,outlet,owner,flat.Id,new("fixed",2500),ct)).StatusCode);
            Assert.Equal(200,(await customers.SetTagDiscountAsync(tenant,outlet,owner,big.Id,new("percentage",5000,100000),ct)).StatusCode);
            // Renaming a tag keeps its discount.
            Assert.Equal(new CustomerTagDiscount("fixed",2500),(await customers.UpdateTagAsync(tenant,outlet,manager,flat.Id,new($"Flat off {run}","general"),ct)).Data!.Discount);
            foreach(var kitchenTicket in (await tickets.TicketAsync(tenant,outlet,owner,session,ct)).Ticket!.Rounds.SelectMany(r=>r.KitchenTickets)){
                var version=kitchenTicket.Version;
                foreach(var step in new[]{"start","ready","serve"})
                    Assert.Equal(200,(await kot.TransitionAsync(tenant,outlet,owner,kitchenTicket.Id,version++,step,ct)).StatusCode);
            }
            var estimate=Assert.IsType<SessionEstimate>((await billing.CashierEstimateAsync(scope,session,ct)).Data);
            var receipt=Assert.IsType<BillRequestReceipt>((await billing.CashierRequestAsync(scope,session,new(Guid.NewGuid(),estimate.Revision),ct)).Data);
            var cashierScope=scope with {ActorId=cashier};
            var ask=new SessionPreviewRequest(receipt.RequestId,estimate.Revision,AutoTagDiscount:true);
            async Task<BillingResult<SessionInvoice>> Preview(SessionPreviewRequest request)=>await billing.PreviewSessionAsync(cashierScope,session,request,ct);
            // No tags on the customer: no discount, and a tag they do not have is refused.
            var plain=(await Preview(ask)).Data!;
            Assert.Equal((0L,null),(plain.Totals.DiscountMinor,plain.CustomerTagId));
            Assert.Equal("tag_discount_changed",(await Preview(new(receipt.RequestId,estimate.Revision,CustomerTagId:ten.Id))).ErrorCode);
            var profile=(await customers.ProfileAsync(tenant,outlet,manager,customer,ct)).Data!;
            Assert.Equal(200,(await customers.SetTagsAsync(tenant,outlet,manager,customer,new([ten.Id,flat.Id,big.Id],profile.Version),ct)).StatusCode);
            // The best tag wins, a cashier may give it above their own limit, and only one discount fits on a bill.
            var best=(await Preview(ask)).Data!;
            Assert.Equal((2500L,flat.Id,$"Flat off {run}"),(best.Totals.DiscountMinor,best.CustomerTagId!.Value,best.CustomerTagName));
            Assert.Equal(1800L,(await Preview(new(receipt.RequestId,estimate.Revision,CustomerTagId:ten.Id))).Data!.Totals.DiscountMinor);
            Assert.Equal("one_discount_only",(await Preview(ask with {Discount=new(DiscountKind.Fixed,100)})).ErrorCode);
            Assert.Equal("one_discount_only",(await Preview(ask with {CouponCode="SAVE10"})).ErrorCode);
            Assert.Equal(0L,(await Preview(ask with {AutoTagDiscount=false})).Data!.Totals.DiscountMinor);
            // The owner changes the discount after the preview: the bill is not issued at either amount until it is checked again.
            Assert.Equal(200,(await customers.SetTagDiscountAsync(tenant,outlet,owner,flat.Id,new("fixed",3000),ct)).StatusCode);
            Assert.Equal("stale_preview",(await billing.IssueSessionAsync(cashierScope,session,new(receipt.RequestId,Guid.NewGuid(),best.PreviewFingerprint,CustomerTagId:flat.Id),ct)).ErrorCode);
            Assert.Equal(200,(await customers.SetTagDiscountAsync(tenant,outlet,owner,flat.Id,new(null,0),ct)).StatusCode);
            Assert.Equal("tag_discount_changed",(await billing.IssueSessionAsync(cashierScope,session,new(receipt.RequestId,Guid.NewGuid(),best.PreviewFingerprint,CustomerTagId:flat.Id),ct)).ErrorCode);
            // A rupee discount above the bill only takes the bill.
            Assert.Equal(200,(await customers.SetTagDiscountAsync(tenant,outlet,owner,flat.Id,new("fixed",99900),ct)).StatusCode);
            Assert.Equal(18000L,(await Preview(ask)).Data!.Totals.DiscountMinor);
            Assert.Equal(200,(await customers.SetTagDiscountAsync(tenant,outlet,owner,flat.Id,new("fixed",2500),ct)).StatusCode);
            best=(await Preview(ask)).Data!;
            var issue=new SessionIssueRequest(receipt.RequestId,Guid.NewGuid(),best.PreviewFingerprint,CustomerTagId:flat.Id);
            var issued=await billing.IssueSessionAsync(cashierScope,session,issue,ct);
            Assert.Equal(BillingOutcome.Created,issued.Outcome);
            Assert.Equal((BillingOutcome.Success,issued.Data!.BillId),((await billing.IssueSessionAsync(cashierScope,session,issue,ct)) is {} again?(again.Outcome,again.Data!.BillId):default));
            var billId=issued.Data!.BillId!.Value;
            // The bill keeps the tag name and amount even after the tag is deleted.
            Assert.Equal(200,(await customers.DeleteTagAsync(tenant,outlet,manager,flat.Id,ct)).StatusCode);
            var printed=(await billing.ReceiptAsync(scope,billId,ct)).Data!;
            Assert.Equal(($"Flat off {run}",2500L),(printed.Bill.CustomerTagName,printed.Bill.Totals.DiscountMinor));
            var ledger=(await billing.LedgerAsync(scope,billId,ct)).Data!;
            Assert.Equal(BillingOutcome.Created,(await billing.RecordAsync(cashierScope,new(billId,Guid.NewGuid(),ledger.Version,PaymentMethod.Upi,ledger.RemainingMinor,null),ct)).Outcome);
            var today=DateOnly.FromDateTime(DateTime.UtcNow.AddHours(5.5));
            var report=(await new SalesReportsRepository(config).ReadAsync(tenant,outlet,owner,today,today,ct)).Report!;
            Assert.Equal(new TagDiscountRow($"Flat off {run}",1,2500),Assert.Single(report.TagDiscounts));
            Assert.Equal(2500L,report.DiscountMinor);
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
