using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

/// <summary>CRM phase 3 against a disposable database with crm_customer_tags.sql applied: tag list, customer tags, notes and the ticket.</summary>
public sealed class CrmCustomerTagsIntegrationTests
{
    [OrderDisposableFact]
    public async Task ManagerTagsACustomerAndTheTicketShowsTheTagsAndAllergyNote()
    {
        var connection=Environment.GetEnvironmentVariable("HOS_ORDER_TEST_CONNECTION")
            ?? throw new InvalidOperationException("Set disposable test connection.");
        var tenant=Guid.Parse(Environment.GetEnvironmentVariable("HOS_ORDER_TEST_TENANT")!);
        var owner=Guid.Parse(Environment.GetEnvironmentVariable("HOS_ORDER_TEST_OWNER")!);
        var config=new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?>{["ConnectionStrings:DefaultConnection"]=AppLogin.For(connection)}).Build();
        var dining=new LiveDiningRepository(config);
        var customers=new CustomerRepository(config);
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
        var outlet=Guid.NewGuid();var manager=Guid.NewGuid();var viewer=Guid.NewGuid();var waiter=Guid.NewGuid();
        var run=Random.Shared.Next(10000000,99999999);
        var phone=$"96{run}";
        // Tag names are unique per restaurant, so each run uses its own.
        var suffix=run.ToString();
        var created=new List<Guid>();
        try{
            await Sql("INSERT INTO public.outlets(id,tenant_id,name) VALUES(@o,@t,'CRM tags fixture')",("o",outlet),("t",tenant));
            foreach(var (user,role) in new[]{(manager,"manager"),(viewer,"viewer"),(waiter,"waiter")}){
                await Sql("INSERT INTO auth.users(id,email) VALUES(@u,@e)",("u",user),("e",user+"@example.invalid"));
                var member=(Guid)(await Sql("INSERT INTO public.tenant_members(tenant_id,user_id,role) VALUES(@t,@u,@r) RETURNING id",("t",tenant),("u",user),("r",role)))!;
                await Sql("INSERT INTO public.staff_outlet_assignments(tenant_id,member_id,outlet_id) VALUES(@t,@m,@o)",("t",tenant),("m",member),("o",outlet));
            }
            var area=(Guid)(await Sql("INSERT INTO public.dining_areas(outlet_id,name) VALUES(@o,'Main') RETURNING id",("o",outlet)))!;
            var table=(Guid)(await Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(@o,@a,'G1',4) RETURNING id",("o",outlet),("a",area)))!;
            Assert.Equal(204,(await dining.ChangeAsync(tenant,outlet,owner,table,LiveTableAction.Open,0,2,ct)).StatusCode);
            var session=(await dining.ReadAsync(tenant,outlet,owner,ct)).Single(x=>x.TableId==table).SessionId!.Value;
            Assert.Equal(204,(await dining.AttachCustomerAsync(tenant,outlet,waiter,session,new(phone,"Rohan"),ct)).StatusCode);
            var customer=Assert.Single(Assert.IsType<CustomerPage>((await customers.ListAsync(tenant,outlet,manager,phone,null,0,25,ct)).Data).Customers);
            Assert.Empty(customer.Tags);

            // The tag list: create, refuse a duplicate name in any case, rename, and list with counts.
            var vip=Assert.IsType<CustomerTagRow>((await customers.CreateTagAsync(tenant,outlet,manager,new($"VIP {suffix}","vip"),ct)).Data);
            created.Add(vip.Id);
            var nuts=Assert.IsType<CustomerTagRow>((await customers.CreateTagAsync(tenant,outlet,manager,new($"Nuts {suffix}","allergy"),ct)).Data);
            created.Add(nuts.Id);
            var spare=Assert.IsType<CustomerTagRow>((await customers.CreateTagAsync(tenant,outlet,manager,new($"Spare {suffix}",null),ct)).Data);
            created.Add(spare.Id);
            Assert.Equal("general",spare.Kind);
            Assert.Equal(409,(await customers.CreateTagAsync(tenant,outlet,manager,new($"vip {suffix}",null),ct)).StatusCode);
            Assert.Equal(400,(await customers.CreateTagAsync(tenant,outlet,manager,new("  ",null),ct)).StatusCode);
            var renamed=Assert.IsType<CustomerTagRow>((await customers.UpdateTagAsync(tenant,outlet,manager,spare.Id,new($"Regular {suffix}","general"),ct)).Data);
            Assert.Equal($"Regular {suffix}",renamed.Name);
            Assert.Equal(409,(await customers.UpdateTagAsync(tenant,outlet,manager,spare.Id,new($"VIP {suffix}",null),ct)).StatusCode);
            Assert.Equal(404,(await customers.UpdateTagAsync(tenant,outlet,manager,Guid.NewGuid(),new("X",null),ct)).StatusCode);

            // Tags on the customer are replaced as a set and checked against the version.
            var profile=Assert.IsType<CustomerProfile>((await customers.ProfileAsync(tenant,outlet,manager,customer.Id,ct)).Data);
            var tagged=await customers.SetTagsAsync(tenant,outlet,manager,customer.Id,new([vip.Id,nuts.Id,renamed.Id],profile.Version),ct);
            Assert.Equal(200,tagged.StatusCode);
            Assert.Equal(3,tagged.Data!.Tags!.Count);
            Assert.Equal(profile.Version+1,tagged.Data.Version);
            Assert.Equal(409,(await customers.SetTagsAsync(tenant,outlet,manager,customer.Id,new([vip.Id],profile.Version),ct)).StatusCode);
            Assert.Equal(400,(await customers.SetTagsAsync(tenant,outlet,manager,customer.Id,new([Guid.NewGuid()],tagged.Data.Version),ct)).StatusCode);
            tagged=await customers.SetTagsAsync(tenant,outlet,manager,customer.Id,new([vip.Id,nuts.Id],tagged.Data.Version),ct);
            Assert.Equal([nuts.Id,vip.Id],tagged.Data!.Tags!.Select(t=>t.Id).OrderBy(id=>id==vip.Id));

            // Notes and the allergy note are saved with the profile.
            var noted=await customers.UpdateAsync(tenant,outlet,manager,customer.Id,
                new("Rohan",null,null,null,tagged.Data.Version,"Likes the corner table","No peanuts or cashew"),ct);
            Assert.Equal(200,noted.StatusCode);
            Assert.Equal(("Likes the corner table","No peanuts or cashew"),(noted.Data!.Notes,noted.Data.AllergyNote));

            // Filter the list by tag.
            var byTag=Assert.IsType<CustomerPage>((await customers.ListAsync(tenant,outlet,manager,null,vip.Id,0,100,ct)).Data);
            var listed=Assert.Single(byTag.Customers);
            Assert.Equal(customer.Id,listed.Id);
            Assert.Equal(2,listed.Tags.Count);
            Assert.Empty(Assert.IsType<CustomerPage>((await customers.ListAsync(tenant,outlet,manager,null,renamed.Id,0,100,ct)).Data).Customers);
            var rows=(await customers.TagsAsync(tenant,outlet,viewer,ct)).Data!;
            Assert.Equal(1,rows.Single(r=>r.Id==vip.Id).Customers);

            // The ticket sees the tags (allergy first) and the allergy note, on the session and on lookup.
            var onTicket=await dining.ReadSessionCustomerAsync(tenant,outlet,waiter,session,ct);
            Assert.Equal(["allergy","vip"],onTicket.Tags!.Select(t=>t.Kind));
            Assert.Equal("No peanuts or cashew",onTicket.AllergyNote);
            var looked=await dining.FindCustomerAsync(tenant,outlet,waiter,"+91"+phone,ct);
            Assert.Equal(("No peanuts or cashew",2),(looked!.AllergyNote,looked.Tags!.Count));

            // Deleting a tag removes it from customers. Viewers and floor staff cannot change tags.
            Assert.Equal(200,(await customers.DeleteTagAsync(tenant,outlet,manager,nuts.Id,ct)).StatusCode);
            Assert.Equal(404,(await customers.DeleteTagAsync(tenant,outlet,manager,nuts.Id,ct)).StatusCode);
            Assert.Single((await dining.ReadSessionCustomerAsync(tenant,outlet,waiter,session,ct)).Tags!);
            await Assert.ThrowsAsync<LiveDiningAccessException>(()=>customers.CreateTagAsync(tenant,outlet,viewer,new("X",null),ct));
            await Assert.ThrowsAsync<LiveDiningAccessException>(()=>customers.SetTagsAsync(tenant,outlet,viewer,customer.Id,new([],0),ct));
            await Assert.ThrowsAsync<LiveDiningAccessException>(()=>customers.TagsAsync(tenant,outlet,waiter,ct));
        }finally{
            await using var cleanup=db.CreateCommand();
            cleanup.CommandText="""
                DELETE FROM public.customer_tags WHERE id = ANY(@tags);
                DELETE FROM public.dining_session_table_assignments WHERE outlet_id=@o;
                DELETE FROM public.live_dining_tables WHERE outlet_id=@o;
                """;
            cleanup.Parameters.AddWithValue("o",outlet);cleanup.Parameters.AddWithValue("tags",created.ToArray());
            try{await cleanup.ExecuteNonQueryAsync(CancellationToken.None);}catch(PostgresException){/* the disposable database is discarded */}
        }
    }
}
