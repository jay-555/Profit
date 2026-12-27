using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

/// <summary>Business customers against a disposable database with customer_gstin.sql applied: ticket, profile, bill and erasure.</summary>
[Collection(TenantBillSettings.Collection)]
public sealed class CustomerGstinIntegrationTests
{
    [OrderDisposableFact]
    public async Task GstinSavedFromTheTicketPrintsOnTheBillAndStaysWithIt()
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
        var first=$"93{run}";
        try{
            await Sql("INSERT INTO public.outlets(id,tenant_id,name) VALUES(@o,@t,'Customer GSTIN fixture')",("o",outlet),("t",tenant));
            foreach(var (user,role) in new[]{(cashier,"cashier"),(waiter,"waiter"),(cook,"kitchen_staff"),(manager,"manager"),(viewer,"viewer")}){
                await Sql("INSERT INTO auth.users(id,email) VALUES(@u,@e)",("u",user),("e",user+"@example.invalid"));
                var member=(Guid)(await Sql("INSERT INTO public.tenant_members(tenant_id,user_id,role) VALUES(@t,@u,@r) RETURNING id",("t",tenant),("u",user),("r",role)))!;
                await Sql("INSERT INTO public.staff_outlet_assignments(tenant_id,member_id,outlet_id) VALUES(@t,@m,@o)",("t",tenant),("m",member),("o",outlet));
            }
            var area=(Guid)(await Sql("INSERT INTO public.dining_areas(outlet_id,name) VALUES(@o,'Main') RETURNING id",("o",outlet)))!;
            var table=(Guid)(await Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(@o,@a,'G1',4) RETURNING id",("o",outlet),("a",area)))!;
            await Sql("INSERT INTO public.menu_categories(id,tenant_id,name,slug) VALUES(@c,@t,'Customer GSTIN',@slug)",("c",category),("t",tenant),("slug",category.ToString()));
            await Sql("INSERT INTO public.kitchen_stations(id,tenant_id,outlet_id,name) VALUES(@a,@t,@o,'Tandoor')",("a",hot),("t",tenant),("o",outlet));
            await Sql("INSERT INTO public.menu_items(id,tenant_id,category_id,station_id,name,base_price) VALUES(@naan,@t,@c,@hot,'Butter Naan',60)",
                ("naan",naan),("t",tenant),("c",category),("hot",hot));
            var taxCategory=(string)(await Sql("SELECT tax_category FROM public.menu_items WHERE id=@m",("m",naan)))!;
            var policy=$"Billing:Policies:{tenant:D}:{outlet:D}:";
            config[policy+"Approved"]="true";config[policy+"TableBillEnabled"]="true";
            config[policy+"Receipt:Approved"]="true";config[policy+"Receipt:Series"]="CGS";config[policy+"Receipt:SellerLegalName"]="Test seller";
            config[policy+"Receipt:SellerAddress"]="Test address";config[policy+"Receipt:Gstin"]="TESTGSTIN";
            config[policy+"Categories:"+taxCategory+":Treatment"]="IntraState";config[policy+"Categories:"+taxCategory+":PriceMode"]="Exclusive";
            config[policy+"Categories:"+taxCategory+":CgstBps"]="250";config[policy+"Categories:"+taxCategory+":SgstBps"]="250";config[policy+"Categories:"+taxCategory+":IgstBps"]="0";

            Assert.Equal(204,(await dining.ChangeAsync(tenant,outlet,owner,table,LiveTableAction.Open,0,2,ct)).StatusCode);
            var session=(await dining.ReadAsync(tenant,outlet,owner,ct)).Single(x=>x.TableId==table).SessionId!.Value;
            Assert.Equal(201,(await tickets.SendRoundAsync(tenant,outlet,waiter,session,new(Guid.NewGuid(),[new(Guid.NewGuid(),naan,null,[],3,null)],null,false),ct)).StatusCode);
            Assert.Equal(204,(await dining.AttachCustomerAsync(tenant,outlet,waiter,session,new(first,"Meera"),ct)).StatusCode);
            // GST details are added from the ticket: a wrong GSTIN is refused, and the details belong to the linked customer.
            var business=new CustomerBusiness("27AAPFU0939F1ZV","Asha Traders","12 MG Road, Pune 411001");
            Assert.Equal(new CustomerBusiness(null,null,null),(await dining.ReadSessionCustomerAsync(tenant,outlet,waiter,session,ct)).Business);
            Assert.Equal(400,(await dining.SetSessionCustomerBusinessAsync(tenant,outlet,waiter,session,business with {Gstin="27AAPFU0939F1ZX"},ct)).StatusCode);
            Assert.Equal(404,(await dining.SetSessionCustomerBusinessAsync(tenant,outlet,waiter,Guid.NewGuid(),business,ct)).StatusCode);
            await Assert.ThrowsAsync<LiveDiningAccessException>(()=>dining.SetSessionCustomerBusinessAsync(tenant,outlet,viewer,session,business,ct));
            Assert.Equal(204,(await dining.SetSessionCustomerBusinessAsync(tenant,outlet,waiter,session,business,ct)).StatusCode);
            Assert.Equal(204,(await dining.SetSessionCustomerBusinessAsync(tenant,outlet,waiter,session,business,ct)).StatusCode);
            Assert.Equal(business,(await dining.ReadSessionCustomerAsync(tenant,outlet,waiter,session,ct)).Business);
            foreach(var kitchenTicket in (await tickets.TicketAsync(tenant,outlet,owner,session,ct)).Ticket!.Rounds.SelectMany(r=>r.KitchenTickets)){
                var version=kitchenTicket.Version;
                foreach(var step in new[]{"start","ready","serve"})
                    Assert.Equal(200,(await kot.TransitionAsync(tenant,outlet,owner,kitchenTicket.Id,version++,step,ct)).StatusCode);
            }
            var estimate=Assert.IsType<SessionEstimate>((await billing.CashierEstimateAsync(scope,session,ct)).Data);
            var receipt=Assert.IsType<BillRequestReceipt>((await billing.CashierRequestAsync(scope,session,new(Guid.NewGuid(),estimate.Revision),ct)).Data);
            var preview=Assert.IsType<SessionInvoice>((await billing.PreviewSessionAsync(scope,session,new(receipt.RequestId,estimate.Revision),ct)).Data);
            var issued=await billing.IssueSessionAsync(scope,session,new(receipt.RequestId,Guid.NewGuid(),preview.PreviewFingerprint),ct);
            Assert.Equal(BillingOutcome.Created,issued.Outcome);
            var billId=issued.Data!.BillId!.Value;
            // The bill printed the buyer, and later changes on the profile never reach it.
            var billed=Assert.IsType<BillReceipt>((await billing.ReceiptAsync(scope,billId,ct)).Data);
            Assert.Equal(business,billed.CustomerBusiness);
            Assert.Equal("27AAPFU0939F1ZV",await Sql("SELECT customer_gstin FROM public.restaurant_bills WHERE id=@b",("b",billId)));
            Assert.Equal(409,(await dining.SetSessionCustomerBusinessAsync(tenant,outlet,waiter,session,new(null,null,null),ct)).StatusCode);
            var customer=(Guid)(await Sql("SELECT id FROM public.restaurant_customers WHERE tenant_id=@t AND phone=@p",("t",tenant),("p","+91"+first)))!;
            var profile=Assert.IsType<CustomerProfile>((await customers.ProfileAsync(tenant,outlet,manager,customer,ct)).Data);
            Assert.Equal(business,profile.Business);
            await Assert.ThrowsAsync<LiveDiningAccessException>(()=>customers.SetBusinessAsync(tenant,outlet,viewer,customer,new("27AAPFU0939F1ZV","Asha Foods","9 Park Street",profile.Version),ct));
            Assert.Equal(400,(await customers.SetBusinessAsync(tenant,outlet,manager,customer,new("27AAPFU0939F1ZX","Asha Foods","9 Park Street",profile.Version),ct)).StatusCode);
            Assert.Equal(409,(await customers.SetBusinessAsync(tenant,outlet,manager,customer,new("27AAPFU0939F1ZV","Asha Foods","9 Park Street",profile.Version-1),ct)).StatusCode);
            Assert.Equal(404,(await customers.SetBusinessAsync(tenant,outlet,manager,Guid.NewGuid(),new("27AAPFU0939F1ZV","Asha Foods","9 Park Street",0),ct)).StatusCode);
            var renamed=Assert.IsType<CustomerProfile>((await customers.SetBusinessAsync(tenant,outlet,manager,customer,new("27AAPFU0939F1ZV","Asha Foods","9 Park Street",profile.Version),ct)).Data);
            Assert.Equal("Asha Foods",renamed.Business!.Name);
            Assert.Equal(business,(await billing.ReceiptAsync(scope,billId,ct)).Data!.CustomerBusiness);
            // Editing the other profile fields leaves the business details alone.
            renamed=Assert.IsType<CustomerProfile>((await customers.UpdateAsync(tenant,outlet,manager,customer,new("Meera",null,null,null,renamed.Version),ct)).Data);
            Assert.Equal("Asha Foods",renamed.Business!.Name);

            // Erasing clears the customer; the issued tax invoice keeps its buyer but not the person's name or phone.
            // Test only: unlink the visit, as if the table had been settled and closed.
            await Sql("DELETE FROM public.dining_session_customers WHERE session_id=@s",("s",session));
            var erased=Assert.IsType<CustomerProfile>((await customers.EraseAsync(tenant,outlet,owner,customer,new(renamed.Version),ct)).Data);
            Assert.Equal(new CustomerBusiness(null,null,null),erased.Business);
            Assert.Equal(409,(await customers.SetBusinessAsync(tenant,outlet,manager,customer,new("27AAPFU0939F1ZV","Asha Foods","9 Park Street",erased.Version),ct)).StatusCode);
            var kept=(await billing.ReceiptAsync(scope,billId,ct)).Data!;
            Assert.Equal((business,null,null),(kept.CustomerBusiness,kept.CustomerName,kept.CustomerPhone));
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
