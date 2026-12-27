using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

/// <summary>CRM phase 4 against a disposable database with crm_customer_consent.sql applied: consent, export and erasure.</summary>
[Collection(TenantBillSettings.Collection)]
public sealed class CrmCustomerConsentIntegrationTests
{
    [OrderDisposableFact]
    public async Task ConsentIsLoggedExportIsOwnerOnlyAndErasureBlanksTheCustomerAndTheirBills()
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
        var first=$"95{run}";var second=$"94{run}";
        try{
            await Sql("INSERT INTO public.outlets(id,tenant_id,name) VALUES(@o,@t,'CRM consent fixture')",("o",outlet),("t",tenant));
            foreach(var (user,role) in new[]{(cashier,"cashier"),(waiter,"waiter"),(cook,"kitchen_staff"),(manager,"manager"),(viewer,"viewer")}){
                await Sql("INSERT INTO auth.users(id,email) VALUES(@u,@e)",("u",user),("e",user+"@example.invalid"));
                var member=(Guid)(await Sql("INSERT INTO public.tenant_members(tenant_id,user_id,role) VALUES(@t,@u,@r) RETURNING id",("t",tenant),("u",user),("r",role)))!;
                await Sql("INSERT INTO public.staff_outlet_assignments(tenant_id,member_id,outlet_id) VALUES(@t,@m,@o)",("t",tenant),("m",member),("o",outlet));
            }
            var area=(Guid)(await Sql("INSERT INTO public.dining_areas(outlet_id,name) VALUES(@o,'Main') RETURNING id",("o",outlet)))!;
            var table=(Guid)(await Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(@o,@a,'C1',4) RETURNING id",("o",outlet),("a",area)))!;
            await Sql("INSERT INTO public.menu_categories(id,tenant_id,name,slug) VALUES(@c,@t,'CRM consent',@slug)",("c",category),("t",tenant),("slug",category.ToString()));
            await Sql("INSERT INTO public.kitchen_stations(id,tenant_id,outlet_id,name) VALUES(@a,@t,@o,'Tandoor')",("a",hot),("t",tenant),("o",outlet));
            await Sql("INSERT INTO public.menu_items(id,tenant_id,category_id,station_id,name,base_price) VALUES(@naan,@t,@c,@hot,'Butter Naan',60)",
                ("naan",naan),("t",tenant),("c",category),("hot",hot));
            var taxCategory=(string)(await Sql("SELECT tax_category FROM public.menu_items WHERE id=@m",("m",naan)))!;
            var policy=$"Billing:Policies:{tenant:D}:{outlet:D}:";
            config[policy+"Approved"]="true";config[policy+"TableBillEnabled"]="true";
            config[policy+"Receipt:Approved"]="true";config[policy+"Receipt:Series"]="CRC";config[policy+"Receipt:SellerLegalName"]="Test seller";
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
            await Sql("INSERT INTO public.restaurant_customers(tenant_id,phone,display_name) VALUES(@t,@p,'Kabir')",("t",tenant),("p","+91"+second));
            var customer=(Guid)(await Sql("SELECT id FROM public.restaurant_customers WHERE tenant_id=@t AND phone=@p",("t",tenant),("p","+91"+first)))!;
            var profile=Assert.IsType<CustomerProfile>((await customers.ProfileAsync(tenant,outlet,manager,customer,ct)).Data);
            Assert.False(profile.MarketingConsent);

            // Consent from the ticket (no version) and from the profile (with version); each change is logged once.
            Assert.Equal(204,(await dining.SetSessionCustomerConsentAsync(tenant,outlet,waiter,session,true,ct)).StatusCode);
            Assert.Equal(204,(await dining.SetSessionCustomerConsentAsync(tenant,outlet,waiter,session,true,ct)).StatusCode);
            var onTicket=await dining.ReadSessionCustomerAsync(tenant,outlet,waiter,session,ct);
            Assert.True(onTicket.MarketingConsent);
            profile=Assert.IsType<CustomerProfile>((await customers.ProfileAsync(tenant,outlet,manager,customer,ct)).Data);
            Assert.Equal((true,"ticket"),(profile.MarketingConsent,profile.ConsentSource));
            Assert.NotNull(profile.ConsentAt);
            Assert.Equal(1L,await Sql("SELECT count(*) FROM public.customer_data_events WHERE customer_id=@c AND action='consent_given'",("c",customer)));
            Assert.Equal(409,(await customers.SetConsentAsync(tenant,outlet,manager,customer,new(false,profile.Version-1),ct)).StatusCode);
            var withdrawn=Assert.IsType<CustomerProfile>((await customers.SetConsentAsync(tenant,outlet,manager,customer,new(false,profile.Version),ct)).Data);
            Assert.Equal((false,"profile"),(withdrawn.MarketingConsent,withdrawn.ConsentSource));
            Assert.Equal(1L,await Sql("SELECT count(*) FROM public.customer_data_events WHERE customer_id=@c AND action='consent_withdrawn'",("c",customer)));
            withdrawn=Assert.IsType<CustomerProfile>((await customers.SetConsentAsync(tenant,outlet,manager,customer,new(true,withdrawn.Version),ct)).Data);
            Assert.Equal(404,(await dining.SetSessionCustomerConsentAsync(tenant,outlet,waiter,Guid.NewGuid(),true,ct)).StatusCode);

            // Export: owner only, full phone, logged with the row count; opted-in only filters.
            await Assert.ThrowsAsync<LiveDiningAccessException>(()=>customers.ExportAsync(tenant,outlet,manager,false,ct));
            var all=Assert.IsType<List<CustomerExportRow>>((await customers.ExportAsync(tenant,outlet,owner,false,ct)).Data);
            Assert.Contains(all,r=>r.Phone=="+91"+first&&r.MarketingConsent&&r.Visits==1);
            Assert.Contains(all,r=>r.Phone=="+91"+second);
            var opted=Assert.IsType<List<CustomerExportRow>>((await customers.ExportAsync(tenant,outlet,owner,true,ct)).Data);
            Assert.Contains(opted,r=>r.Phone=="+91"+first);
            Assert.DoesNotContain(opted,r=>r.Phone=="+91"+second);
            Assert.Equal((long)opted.Count,await Sql("SELECT (detail->>'rows')::bigint FROM public.customer_data_events WHERE tenant_id=@t AND action='exported' AND actor=@a ORDER BY at DESC LIMIT 1",("t",tenant),("a",owner)));

            // Erase: owner only, refused while they are on an open table, then blanks the customer and their bills.
            await Assert.ThrowsAsync<LiveDiningAccessException>(()=>customers.EraseAsync(tenant,outlet,manager,customer,new(withdrawn.Version),ct));
            Assert.Equal(409,(await customers.EraseAsync(tenant,outlet,owner,customer,new(withdrawn.Version),ct)).StatusCode);
            // Test only: unlink the visit, as if the table had been settled and closed. The bill keeps the customer.
            await Sql("DELETE FROM public.dining_session_customers WHERE session_id=@s",("s",session));
            Assert.Equal(409,(await customers.EraseAsync(tenant,outlet,owner,customer,new(withdrawn.Version-1),ct)).StatusCode);
            var erased=await customers.EraseAsync(tenant,outlet,owner,customer,new(withdrawn.Version),ct);
            Assert.Equal(200,erased.StatusCode);
            Assert.Equal((null,null,false),(erased.Data!.Phone,erased.Data.Name,erased.Data.MarketingConsent));
            Assert.NotNull(erased.Data.ErasedAt);
            Assert.Equal((1,total),(erased.Data.Bills,erased.Data.SpendMinor));
            Assert.Equal(DBNull.Value,await Sql("SELECT customer_phone FROM public.restaurant_bills WHERE id=@b",("b",billId)) ?? DBNull.Value);
            Assert.Equal(DBNull.Value,await Sql("SELECT customer_name FROM public.restaurant_bills WHERE id=@b",("b",billId)) ?? DBNull.Value);
            Assert.Equal(64,((string)(await Sql("SELECT customer_phone_hash FROM public.restaurant_bills WHERE id=@b",("b",billId)))!).Length);
            Assert.Equal(1L,await Sql("SELECT count(*) FROM public.customer_data_events WHERE customer_id=@c AND action='erased'",("c",customer)));
            Assert.Equal(0L,await Sql("SELECT count(*) FROM public.customer_data_events WHERE detail::text LIKE '%'||@p||'%'",("p",first)));
            // Erased customers leave the list and the export, cannot be edited again, and their number can be used afresh.
            Assert.DoesNotContain(Assert.IsType<CustomerPage>((await customers.ListAsync(tenant,outlet,manager,null,null,0,100,ct)).Data).Customers,c=>c.Id==customer);
            Assert.DoesNotContain(Assert.IsType<List<CustomerExportRow>>((await customers.ExportAsync(tenant,outlet,owner,false,ct)).Data),r=>r.Phone=="+91"+first);
            Assert.Equal(409,(await customers.UpdateAsync(tenant,outlet,manager,customer,new("X",null,null,null,erased.Data.Version),ct)).StatusCode);
            Assert.Equal(409,(await customers.SetConsentAsync(tenant,outlet,manager,customer,new(true,erased.Data.Version),ct)).StatusCode);
            Assert.Equal(409,(await customers.EraseAsync(tenant,outlet,owner,customer,new(erased.Data.Version),ct)).StatusCode);
            Assert.Null(await dining.FindCustomerAsync(tenant,outlet,manager,"+91"+first,ct));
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
