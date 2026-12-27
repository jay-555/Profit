using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Microsoft.IdentityModel.Tokens;
using Npgsql;
using Xunit;

namespace HospitalityOS.Application.Tests;

/// <summary>What reaches the activity log and who can read which part of it, through the real HTTP pipeline.</summary>
public sealed class AuditLogIntegrationTests
{
    private const string Key="fixture-only-signing-key-never-use-in-production-123456789";
    private const string Mine="/api/tenants/current/audit-log";
    private const string All="/api/admin/audit-log";

    private sealed class Factory(string connection):WebApplicationFactory<Program>
    {
        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            builder.UseEnvironment("Testing");
            var settings=new Dictionary<string,string?>{
                ["Supabase:Url"]="https://fixture.invalid",["Supabase:Audience"]="authenticated",["Supabase:JwtSecret"]=Key,
                ["Database:AutoMigrate"]="false",["ConnectionStrings:DefaultConnection"]=connection
            };
            foreach(var entry in settings)builder.UseSetting(entry.Key,entry.Value);
            builder.ConfigureAppConfiguration((_,config)=>config.AddInMemoryCollection(settings));
        }
    }

    private static string Jwt(Guid user,string session)=>new JwtSecurityTokenHandler().WriteToken(new JwtSecurityToken(
        issuer:"https://fixture.invalid/auth/v1",audience:"authenticated",
        claims:[new Claim("sub",user.ToString()),new Claim("role","authenticated"),new Claim("session_id",session),new Claim("aal","aal1"),
            new Claim("iat",DateTimeOffset.UtcNow.ToUnixTimeSeconds().ToString(),ClaimValueTypes.Integer64)],
        notBefore:DateTime.UtcNow.AddMinutes(-5),expires:DateTime.UtcNow.AddMinutes(10),
        signingCredentials:new SigningCredentials(new SymmetricSecurityKey(Encoding.UTF8.GetBytes(Key)),SecurityAlgorithms.HmacSha256)));

    [InventoryIntegrationFact]
    public async Task Entries_are_scoped_searchable_and_never_lost()
    {
        var connection=Environment.GetEnvironmentVariable("HOS_LIVE_TEST_CONNECTION")??throw new InvalidOperationException("Disposable connection required.");
        await using var db=new NpgsqlConnection(connection);await db.OpenAsync();
        async Task<object?> Sql(string sql,params (string,object)[] args)
        {
            await using var cmd=new NpgsqlCommand(sql,db);
            foreach(var (key,value) in args)cmd.Parameters.AddWithValue(key,value);
            return await cmd.ExecuteScalarAsync();
        }
        Assert.Equal("YES",await Sql("SELECT current_setting('hospitalityos.disposable',true)"));

        Guid tenant=Guid.NewGuid(),other=Guid.NewGuid(),north=Guid.NewGuid(),south=Guid.NewGuid();
        Guid super=Guid.NewGuid(),owner=Guid.NewGuid(),cashier=Guid.NewGuid(),lead=Guid.NewGuid(),rival=Guid.NewGuid();
        // Told apart from other runs on the same database.
        var tag=tenant.ToString("N")[..6];
        string Email(Guid user)=>user.ToString("N")+"@example.invalid";
        foreach(var (user,name) in new[]{(super,"Sam "+tag),(owner,"Omar "+tag),(cashier,"Chitra "+tag),(lead,"Lata "+tag),(rival,"Ravi "+tag)})
            await Sql("""
                INSERT INTO auth.users(id,email) VALUES(@id,@email);
                INSERT INTO public.profiles(id,email,full_name) VALUES(@id,@email,@name) ON CONFLICT (id) DO UPDATE SET full_name=excluded.full_name;
                """,("id",user),("email",Email(user)),("name",name));
        await Sql("""
            INSERT INTO public.platform_admins(user_id) VALUES(@super);
            INSERT INTO public.tenants(id,name,slug) VALUES(@tenant,'Log Test',@slug),(@other,'Other Test',@otherSlug);
            INSERT INTO public.outlets(id,tenant_id,name) VALUES(@north,@tenant,'North'),(@south,@tenant,'South');
            """,("super",super),("tenant",tenant),("slug","log-"+tenant.ToString("N")),("other",other),("otherSlug","log-"+other.ToString("N")),
            ("north",north),("south",south));
        async Task<Guid> Join(Guid at,Guid user,string role)=>(Guid)(await Sql(
            "INSERT INTO public.tenant_members(tenant_id,user_id,role) VALUES(@tenant,@user,@role) RETURNING id",
            ("tenant",at),("user",user),("role",role)))!;
        await Join(tenant,owner,"owner");await Join(other,rival,"owner");
        var cashierMember=await Join(tenant,cashier,"cashier");
        var leadMember=await Join(tenant,lead,"manager");
        foreach(var (member,outlet) in new[]{(cashierMember,south),(leadMember,north)})
            await Sql("INSERT INTO public.staff_outlet_assignments(tenant_id,member_id,outlet_id) VALUES(@t,@m,@o)",("t",tenant),("m",member),("o",outlet));
        // The owner lets this one manager read the log.
        await Sql("INSERT INTO public.tenant_permission_overrides(member_id,permission_key,allowed) VALUES(@m,'audit:read',true)",("m",leadMember));

        await using var factory=new Factory(connection);
        using var client=factory.CreateClient(new WebApplicationFactoryClientOptions{BaseAddress=new Uri("https://localhost"),AllowAutoRedirect=false});
        async Task<HttpResponseMessage> Send(HttpMethod method,string path,Guid? user=null,object? body=null,string? session=null)
        {
            var request=new HttpRequestMessage(method,path){Content=body is null?null:JsonContent.Create(body)};
            if(user is Guid id)
            {
                request.Headers.Authorization=new AuthenticationHeaderValue("Bearer",Jwt(id,session??Guid.NewGuid().ToString()));
                if(id!=super)request.Headers.Add("X-Tenant-Id",(id==rival?other:tenant).ToString());
            }
            return await client.SendAsync(request);
        }
        async Task<JsonElement> Page(string path,Guid user)
        {
            var response=await Send(HttpMethod.Get,path,user);
            Assert.True(response.StatusCode==HttpStatusCode.OK,path+" "+await response.Content.ReadAsStringAsync());
            return await response.Content.ReadFromJsonAsync<JsonElement>();
        }
        async Task<JsonElement[]> Entries(string path,Guid user)=>(await Page(path,user)).GetProperty("entries").EnumerateArray().ToArray();
        static string? Text(JsonElement entry,string name)=>entry.GetProperty(name).GetString();
        static string[] Actions(IEnumerable<JsonElement> entries)=>entries.Select(e=>Text(e,"action")!).ToArray();

        // A role change is found by the person and by the outlet, with the old and new role.
        var changed=await Send(HttpMethod.Patch,$"/api/tenants/current/members/{cashierMember}",owner,new {role="waiter"});
        Assert.True(changed.IsSuccessStatusCode,await changed.Content.ReadAsStringAsync());
        var update=Assert.Single(await Entries($"{Mine}?personId={cashier}&outletId={south}",owner));
        Assert.Equal(("member.updated","Omar "+tag,"Chitra "+tag,"South"),
            (Text(update,"action"),Text(update,"actorName"),Text(update,"subjectName"),Text(update,"outletName")));
        Assert.Equal("cashier",update.GetProperty("details").GetProperty("previousRole").GetString());
        Assert.Equal("waiter",update.GetProperty("details").GetProperty("role").GetString());

        // The Super Admin switches the restaurant off and on. They see their own name; the restaurant sees the team.
        foreach(var isActive in new[]{false,true})
            Assert.Equal(HttpStatusCode.OK,(await Send(HttpMethod.Patch,$"/api/admin/restaurants/{tenant}/status",super,new {isActive})).StatusCode);
        var asSuper=await Entries($"{All}?tenantId={tenant}&category=platform",super);
        Assert.Equal(["restaurant.enabled","restaurant.disabled","restaurant.registered"],Actions(asSuper));
        Assert.All(asSuper[..2],e=>Assert.Equal("Sam "+tag,Text(e,"actorName")));
        // Created straight in the database by this test, so nobody is named.
        Assert.Equal("database",Text(asSuper[2],"actorKind"));
        var asOwner=await Entries($"{Mine}?search=disabled",owner);
        Assert.Equal("Platform team",Text(Assert.Single(asOwner),"actorName"));
        Assert.Null(Text(asOwner[0],"actorId"));
        Assert.Empty(await Entries($"{Mine}?search=Sam",owner));
        Assert.Empty(await Entries($"{Mine}?personId={super}",owner));
        // Reading a restaurant's log is itself in that log, once an hour.
        await Page($"{All}?tenantId={tenant}",super);
        Assert.Single(await Entries($"{Mine}?category=log",owner));

        // Sign-ins: once per session, for a Super Admin too, and wrong email passwords the app reports.
        string session=Guid.NewGuid().ToString(),superSession=Guid.NewGuid().ToString();
        foreach(var user in new[]{owner,owner,super,super})
            Assert.Equal(HttpStatusCode.NoContent,(await Send(HttpMethod.Post,"/api/sign-ins",user,session:user==super?superSession:session)).StatusCode);
        Assert.Single(await Entries($"{Mine}?category=sign_in&personId={owner}",owner));
        Assert.Equal(["sign_in.signed_in"],Actions(await Entries($"{All}?category=sign_in&personId={super}",super)));
        foreach(var _ in Enumerable.Range(0,12))
            Assert.Equal(HttpStatusCode.NoContent,(await Send(HttpMethod.Post,"/api/sign-ins/failed",body:new {email=Email(owner).ToUpperInvariant()})).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent,(await Send(HttpMethod.Post,"/api/sign-ins/failed",body:new {email="nobody-"+tag+"@example.invalid"})).StatusCode);
        var wrong=await Entries($"{Mine}?search=wrong%20password",owner);
        Assert.Equal(10,wrong.Length);
        Assert.True(wrong[0].GetProperty("details").GetProperty("reportedByApp").GetBoolean());

        // An outlet reader sees that outlet only: not the other one, and nothing about the whole restaurant.
        await Sql("""
            INSERT INTO hospitality_private.sign_in_event(tenant_id,member_id,kind,method,device,outlet_id) VALUES(@t,@m,'signed_in','till','North desk',@o)
            """,("t",tenant),("m",leadMember),("o",north));
        var seen=await Entries(Mine,lead);
        Assert.Equal("North desk",Text(Assert.Single(seen),"device"));
        Assert.Empty(await Entries($"{Mine}?outletId={south}",lead));
        var options=await Page(Mine+"/filters",lead);
        Assert.Equal(["North"],options.GetProperty("outlets").EnumerateArray().Select(o=>Text(o,"name")));
        Assert.Equal(["Lata "+tag],options.GetProperty("people").EnumerateArray().Select(o=>Text(o,"name")));
        Assert.Empty(options.GetProperty("restaurants").EnumerateArray());

        // No permission, another restaurant, or the Super Admin's page: refused.
        foreach(var path in new[]{Mine,Mine+"/filters"})Assert.Equal(HttpStatusCode.Forbidden,(await Send(HttpMethod.Get,path,cashier)).StatusCode);
        foreach(var path in new[]{All,All+"/filters"})Assert.Equal(HttpStatusCode.Forbidden,(await Send(HttpMethod.Get,path,owner)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized,(await Send(HttpMethod.Get,Mine)).StatusCode);
        // Asking for someone else's restaurant changes nothing; the caller's own always wins.
        Assert.All(await Entries($"{Mine}?tenantId={tenant}",rival),e=>Assert.Equal(other,e.GetProperty("tenantId").GetGuid()));

        // Older entries continue where the page stopped, without gaps or repeats.
        var everything=(await Entries(Mine+"?limit=100",owner)).Select(e=>e.GetProperty("id").GetInt64()).ToArray();
        var walked=new List<long>();
        string? next=null;
        do
        {
            var page=await Page($"{Mine}?limit=4&cursor={next}",owner);
            walked.AddRange(page.GetProperty("entries").EnumerateArray().Select(e=>e.GetProperty("id").GetInt64()));
            next=Text(page,"next");
        } while(next is not null);
        Assert.True(everything.Length>8);
        Assert.Equal(everything,walked);

        // Dates are whole days in India; symbols in a search are just symbols.
        var today=DateOnly.FromDateTime(DateTime.UtcNow.AddMinutes(330));
        Assert.Equal(everything.Length,(await Entries($"{Mine}?limit=100&from={today:yyyy-MM-dd}&to={today:yyyy-MM-dd}",owner)).Length);
        Assert.Empty(await Entries($"{Mine}?from={today.AddDays(-3):yyyy-MM-dd}&to={today.AddDays(-1):yyyy-MM-dd}",owner));
        Assert.Empty(await Entries(Mine+"?search=%25",owner));
        Assert.Equal(HttpStatusCode.BadRequest,(await Send(HttpMethod.Get,$"{Mine}?from={today:yyyy-MM-dd}&to={today.AddDays(-1):yyyy-MM-dd}",owner)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest,(await Send(HttpMethod.Get,Mine+"?category=orders",owner)).StatusCode);

        // Removing someone keeps their entries, and says who was removed.
        Assert.True((await Send(HttpMethod.Delete,$"/api/tenants/current/members/{cashierMember}",owner)).IsSuccessStatusCode);
        var about=await Entries($"{Mine}?search=chitra%20{tag}",owner);
        Assert.Equal(["member.removed","member.updated"],Actions(about));
    }

    [InventoryIntegrationFact]
    public async Task Opening_a_customer_profile_is_recorded_once_without_their_name_or_number()
    {
        var connection=Environment.GetEnvironmentVariable("HOS_LIVE_TEST_CONNECTION")??throw new InvalidOperationException("Disposable connection required.");
        await using var db=new NpgsqlConnection(connection);await db.OpenAsync();
        Guid tenant=Guid.NewGuid(),outlet=Guid.NewGuid(),owner=Guid.NewGuid(),customer=Guid.NewGuid();
        await using(var setup=new NpgsqlCommand("""
            INSERT INTO auth.users(id,email) VALUES(@owner,@email);
            INSERT INTO public.profiles(id,email,full_name) VALUES(@owner,@email,'Omar') ON CONFLICT (id) DO UPDATE SET full_name='Omar';
            INSERT INTO public.tenants(id,name,slug) VALUES(@tenant,'Profile Test',@slug);
            INSERT INTO public.outlets(id,tenant_id,name) VALUES(@outlet,@tenant,'Main');
            INSERT INTO public.tenant_members(tenant_id,user_id,role) VALUES(@tenant,@owner,'owner');
            INSERT INTO public.restaurant_customers(id,tenant_id,phone,display_name) VALUES(@customer,@tenant,'+919800012345','Meera Guest');
            """,db))
        {
            setup.Parameters.AddWithValue("owner",owner);setup.Parameters.AddWithValue("email",owner.ToString("N")+"@example.invalid");
            setup.Parameters.AddWithValue("tenant",tenant);setup.Parameters.AddWithValue("slug","profile-"+tenant.ToString("N"));
            setup.Parameters.AddWithValue("outlet",outlet);setup.Parameters.AddWithValue("customer",customer);
            await setup.ExecuteNonQueryAsync();
        }
        await using var factory=new Factory(connection);
        using var client=factory.CreateClient(new WebApplicationFactoryClientOptions{BaseAddress=new Uri("https://localhost"),AllowAutoRedirect=false});
        client.DefaultRequestHeaders.Authorization=new AuthenticationHeaderValue("Bearer",Jwt(owner,Guid.NewGuid().ToString()));
        client.DefaultRequestHeaders.Add("X-Tenant-Id",tenant.ToString());
        client.DefaultRequestHeaders.Add("X-Outlet-Id",outlet.ToString());

        // Not found is not a view.
        Assert.Equal(HttpStatusCode.NotFound,(await client.GetAsync($"/api/tenants/current/customers/{Guid.NewGuid()}")).StatusCode);
        foreach(var _ in Enumerable.Range(0,2))
        {
            var opened=await client.GetAsync($"/api/tenants/current/customers/{customer}");
            Assert.True(opened.IsSuccessStatusCode,await opened.Content.ReadAsStringAsync());
        }

        var text=await client.GetStringAsync(Mine+"?category=customers");
        var entries=JsonDocument.Parse(text).RootElement.GetProperty("entries").EnumerateArray().ToArray();
        // Two, if the ten-minute window happened to turn between the calls.
        Assert.InRange(entries.Length,1,2);
        Assert.Equal(("customer.viewed","Omar","Main"),(entries[0].GetProperty("action").GetString(),
            entries[0].GetProperty("actorName").GetString(),entries[0].GetProperty("outletName").GetString()));
        Assert.Equal(customer,entries[0].GetProperty("details").GetProperty("customerId").GetGuid());
        Assert.DoesNotContain("Meera",text);
        Assert.DoesNotContain("9800012345",text);
    }
}
