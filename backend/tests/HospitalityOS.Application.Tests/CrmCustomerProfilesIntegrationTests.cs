using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

/// <summary>CRM phase 2 against a disposable database with crm_customer_profiles.sql applied: the Customers page, profile, bills and edits.</summary>
[Collection(TenantBillSettings.Collection)]
public sealed class CrmCustomerProfilesIntegrationTests
{
    [OrderDisposableFact]
    public async Task ManagerFindsACustomerSeesTheirHistoryAndEditsTheProfile()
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
        var first=$"98{run}";var second=$"97{run}";
        try{
            await Sql("INSERT INTO public.outlets(id,tenant_id,name) VALUES(@o,@t,'CRM profile fixture')",("o",outlet),("t",tenant));
            foreach(var (user,role) in new[]{(cashier,"cashier"),(waiter,"waiter"),(cook,"kitchen_staff"),(manager,"manager"),(viewer,"viewer")}){
                await Sql("INSERT INTO auth.users(id,email) VALUES(@u,@e)",("u",user),("e",user+"@example.invalid"));
                var member=(Guid)(await Sql("INSERT INTO public.tenant_members(tenant_id,user_id,role) VALUES(@t,@u,@r) RETURNING id",("t",tenant),("u",user),("r",role)))!;
                await Sql("INSERT INTO public.staff_outlet_assignments(tenant_id,member_id,outlet_id) VALUES(@t,@m,@o)",("t",tenant),("m",member),("o",outlet));
            }
            var area=(Guid)(await Sql("INSERT INTO public.dining_areas(outlet_id,name) VALUES(@o,'Main') RETURNING id",("o",outlet)))!;
            var table=(Guid)(await Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(@o,@a,'P1',4) RETURNING id",("o",outlet),("a",area)))!;
            await Sql("INSERT INTO public.menu_categories(id,tenant_id,name,slug) VALUES(@c,@t,'CRM profiles',@slug)",("c",category),("t",tenant),("slug",category.ToString()));
            await Sql("INSERT INTO public.kitchen_stations(id,tenant_id,outlet_id,name) VALUES(@a,@t,@o,'Tandoor')",("a",hot),("t",tenant),("o",outlet));
            await Sql("INSERT INTO public.menu_items(id,tenant_id,category_id,station_id,name,base_price) VALUES(@naan,@t,@c,@hot,'Butter Naan',60)",
                ("naan",naan),("t",tenant),("c",category),("hot",hot));
            var taxCategory=(string)(await Sql("SELECT tax_category FROM public.menu_items WHERE id=@m",("m",naan)))!;
            var policy=$"Billing:Policies:{tenant:D}:{outlet:D}:";
            config[policy+"Approved"]="true";config[policy+"TableBillEnabled"]="true";
            config[policy+"Receipt:Approved"]="true";config[policy+"Receipt:Series"]="CRP";config[policy+"Receipt:SellerLegalName"]="Test seller";
            config[policy+"Receipt:SellerAddress"]="Test address";config[policy+"Receipt:Gstin"]="TESTGSTIN";
            config[policy+"Categories:"+taxCategory+":Treatment"]="IntraState";config[policy+"Categories:"+taxCategory+":PriceMode"]="Exclusive";
            config[policy+"Categories:"+taxCategory+":CgstBps"]="250";config[policy+"Categories:"+taxCategory+":SgstBps"]="250";config[policy+"Categories:"+taxCategory+":IgstBps"]="0";

            Assert.Equal(204,(await dining.ChangeAsync(tenant,outlet,owner,table,LiveTableAction.Open,0,2,ct)).StatusCode);
            var session=(await dining.ReadAsync(tenant,outlet,owner,ct)).Single(x=>x.TableId==table).SessionId!.Value;
            Assert.Equal(201,(await tickets.SendRoundAsync(tenant,outlet,waiter,session,new(Guid.NewGuid(),[new(Guid.NewGuid(),naan,null,[],3,null)],null,false),ct)).StatusCode);
            Assert.Equal(204,(await dining.AttachCustomerAsync(tenant,outlet,waiter,session,new(first,"Meera"),ct)).StatusCode);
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
            var total=preview.Totals.TotalMinor;
            // A second customer with no visits yet.
            var takeaway=(Guid)(await Sql("INSERT INTO public.restaurant_customers(tenant_id,phone,display_name) VALUES(@t,@p,'Kabir') RETURNING id",("t",tenant),("p","+91"+second)))!;

            // Find by the last digits of the phone, or by part of the name. The list masks the phone.
            var byDigits=Assert.IsType<CustomerPage>((await customers.ListAsync(tenant, outlet, manager, first, null, 0,25,ct)).Data);
            var row=Assert.Single(byDigits.Customers);
            Assert.Equal(("Meera","••••"+first[^4..],1,total),(row.Name,row.Phone,row.Visits,row.SpendMinor));
            Assert.Contains(Assert.IsType<CustomerPage>((await customers.ListAsync(tenant, outlet, manager, "eer", null, 0,100,ct)).Data).Customers,c=>c.Id==row.Id);
            Assert.Equal(400,(await customers.ListAsync(tenant, outlet, manager, "12", null, 0,25,ct)).StatusCode);
            Assert.Equal(400,(await customers.ListAsync(tenant, outlet, manager, null, null, 0,101,ct)).StatusCode);

            // The profile adds up visits, bills, spend and the dishes they order most.
            var profile=Assert.IsType<CustomerProfile>((await customers.ProfileAsync(tenant,outlet,manager,row.Id,ct)).Data);
            Assert.Equal(("+91"+first,1,1,total,total),(profile.Phone,profile.Visits,profile.Bills,profile.SpendMinor,profile.AverageBillMinor));
            Assert.Equal(new CustomerDish("Butter Naan",3),Assert.Single(profile.TopDishes));
            var newcomer=Assert.IsType<CustomerProfile>((await customers.ProfileAsync(tenant,outlet,manager,takeaway,ct)).Data);
            Assert.Equal((0,0,0L,0L),(newcomer.Visits,newcomer.Bills,newcomer.SpendMinor,newcomer.AverageBillMinor));
            Assert.Equal(404,(await customers.ProfileAsync(tenant,outlet,manager,Guid.NewGuid(),ct)).StatusCode);

            // Every bill of theirs, with its outlet.
            var bills=Assert.IsType<CustomerBillPage>((await customers.BillsAsync(tenant,outlet,manager,row.Id,0,20,ct)).Data);
            var bill=Assert.Single(bills.Bills);
            Assert.Equal((billId,outlet,"CRM profile fixture",total),(bill.BillId,bill.OutletId,bill.OutletName,bill.TotalMinor));
            Assert.Empty(Assert.IsType<CustomerBillPage>((await customers.BillsAsync(tenant,outlet,manager,takeaway,0,20,ct)).Data).Bills);

            // Managers edit the profile; a stale version is refused; bad input is refused.
            var edited=await customers.UpdateAsync(tenant,outlet,manager,row.Id,new("Meera Shah","Meera@Example.com",new DateOnly(1990,5,4),null,profile.Version),ct);
            Assert.Equal(200,edited.StatusCode);
            Assert.Equal(("Meera Shah","meera@example.com",new DateOnly(1990,5,4),profile.Version+1),(edited.Data!.Name,edited.Data.Email,edited.Data.Birthday,edited.Data.Version));
            Assert.Equal(409,(await customers.UpdateAsync(tenant,outlet,manager,row.Id,new("Other",null,null,null,profile.Version),ct)).StatusCode);
            Assert.Equal(400,(await customers.UpdateAsync(tenant,outlet,manager,row.Id,new("Meera",  "not-an-email",null,null,edited.Data.Version),ct)).StatusCode);
            Assert.Equal(400,(await customers.UpdateAsync(tenant,outlet,manager,row.Id,new("Meera",null,DateOnly.FromDateTime(DateTime.UtcNow.AddDays(3)),null,edited.Data.Version),ct)).StatusCode);
            Assert.Equal(404,(await customers.UpdateAsync(tenant,outlet,manager,Guid.NewGuid(),new("X",null,null,null,0),ct)).StatusCode);
            // The bill keeps the name it was issued with.
            Assert.Equal("Meera",await Sql("SELECT customer_name FROM public.restaurant_bills WHERE id=@b",("b",billId)));

            // Viewer can read but not edit; cashier, waiter and kitchen use the ticket only.
            Assert.Equal(200,(await customers.ProfileAsync(tenant,outlet,viewer,row.Id,ct)).StatusCode);
            await Assert.ThrowsAsync<LiveDiningAccessException>(()=>customers.UpdateAsync(tenant,outlet,viewer,row.Id,new("X",null,null,null,edited.Data.Version),ct));
            foreach(var floor in new[]{cashier,waiter,cook})
                await Assert.ThrowsAsync<LiveDiningAccessException>(()=>customers.ListAsync(tenant, outlet, floor, null, null, 0,25,ct));
            await Assert.ThrowsAsync<LiveDiningAccessException>(()=>customers.ListAsync(tenant, outlet, Guid.NewGuid(), null, null, 0,25,ct));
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
