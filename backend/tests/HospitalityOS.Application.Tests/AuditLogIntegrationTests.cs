using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text;
using System.Text.Json;
using HospitalityOS.Application.Abstractions.Audit;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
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

    /// <summary>Stands in for the bucket: the first copy of a day is the one that counts.</summary>
    private sealed class Copies:ISealCopies
    {
        public readonly Dictionary<DateOnly,IReadOnlyList<SealMark>> Days=[];
        public bool Down;
        public bool IsOn=>true;
        public Task<bool> HasAsync(DateOnly day,CancellationToken ct=default)=>Task.FromResult(Days.ContainsKey(day));
        public Task SaveAsync(DateOnly day,IReadOnlyList<SealMark> seals,CancellationToken ct=default){Days.TryAdd(day,seals);return Task.CompletedTask;}
        public Task<IReadOnlyDictionary<DateOnly,IReadOnlyList<SealMark>>> ReadAsync(CancellationToken ct=default)=>
            Down?throw new HttpRequestException("Fixture is down"):Task.FromResult<IReadOnlyDictionary<DateOnly,IReadOnlyList<SealMark>>>(Days);
    }

    private sealed class Factory(string connection,ISealCopies? copies=null):WebApplicationFactory<Program>
    {
        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            builder.UseEnvironment("Testing");
            var settings=new Dictionary<string,string?>{
                ["Supabase:Url"]="https://fixture.invalid",["Supabase:Audience"]="authenticated",["Supabase:JwtSecret"]=Key,
                ["Database:AutoMigrate"]="false",["OutletPricing:Enabled"]="true",["ConnectionStrings:DefaultConnection"]=AppLogin.For(connection)
            };
            foreach(var entry in settings)builder.UseSetting(entry.Key,entry.Value);
            builder.ConfigureAppConfiguration((_,config)=>config.AddInMemoryCollection(settings));
            if(copies is not null)builder.ConfigureTestServices(services=>services.AddSingleton(copies));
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
        var seen=await Entries(Mine+"?category=sign_in",lead);
        Assert.Equal("North desk",Text(Assert.Single(seen),"device"));
        Assert.All(await Entries(Mine,lead),e=>Assert.Equal("North",Text(e,"outletName")));
        Assert.Empty(await Entries($"{Mine}?outletId={south}",lead));
        var options=await Page(Mine+"/filters",lead);
        Assert.Equal(["North"],options.GetProperty("outlets").EnumerateArray().Select(o=>Text(o,"name")));
        Assert.Equal(["Lata "+tag],options.GetProperty("people").EnumerateArray().Select(o=>Text(o,"name")));
        Assert.Empty(options.GetProperty("restaurants").EnumerateArray());

        // No permission, another restaurant, or the Super Admin's page: refused.
        foreach(var path in new[]{Mine,Mine+"/filters",Mine+"/people"})Assert.Equal(HttpStatusCode.Forbidden,(await Send(HttpMethod.Get,path,cashier)).StatusCode);
        foreach(var path in new[]{All,All+"/filters",All+"/people"})Assert.Equal(HttpStatusCode.Forbidden,(await Send(HttpMethod.Get,path,owner)).StatusCode);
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
        Assert.Equal(HttpStatusCode.BadRequest,(await Send(HttpMethod.Get,Mine+"?category=everything",owner)).StatusCode);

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

    [InventoryIntegrationFact]
    public async Task Menu_and_settings_changes_keep_who_the_old_value_and_the_new_one()
    {
        var connection=Environment.GetEnvironmentVariable("HOS_LIVE_TEST_CONNECTION")??throw new InvalidOperationException("Disposable connection required.");
        await using var db=new NpgsqlConnection(connection);await db.OpenAsync();
        Guid tenant=Guid.NewGuid(),north=Guid.NewGuid(),south=Guid.NewGuid(),owner=Guid.NewGuid();
        async Task<object?> Sql(string sql,params (string,object)[] args)
        {
            await using var cmd=new NpgsqlCommand(sql,db);
            foreach(var (key,value) in args)cmd.Parameters.AddWithValue(key,value);
            return await cmd.ExecuteScalarAsync();
        }
        await Sql("""
            INSERT INTO auth.users(id,email) VALUES(@owner,@email);
            INSERT INTO public.profiles(id,email,full_name) VALUES(@owner,@email,'Omar') ON CONFLICT (id) DO UPDATE SET full_name='Omar';
            INSERT INTO public.tenants(id,name,slug) VALUES(@tenant,'Settings Test',@slug);
            INSERT INTO public.outlets(id,tenant_id,name) VALUES(@north,@tenant,'North'),(@south,@tenant,'South');
            INSERT INTO public.tenant_members(tenant_id,user_id,role) VALUES(@tenant,@owner,'owner');
            """,("owner",owner),("email",owner.ToString("N")+"@example.invalid"),("tenant",tenant),("slug","settings-"+tenant.ToString("N")),
            ("north",north),("south",south));

        await using var factory=new Factory(connection);
        using var client=factory.CreateClient(new WebApplicationFactoryClientOptions{BaseAddress=new Uri("https://localhost"),AllowAutoRedirect=false});
        client.DefaultRequestHeaders.Authorization=new AuthenticationHeaderValue("Bearer",Jwt(owner,Guid.NewGuid().ToString()));
        client.DefaultRequestHeaders.Add("X-Tenant-Id",tenant.ToString());
        client.DefaultRequestHeaders.Add("X-Outlet-Id",north.ToString());
        async Task<JsonElement> Save(HttpMethod method,string path,object? body=null)
        {
            var response=await client.SendAsync(new HttpRequestMessage(method,"/api/tenants/current/"+path){Content=body is null?null:JsonContent.Create(body)});
            var text=await response.Content.ReadAsStringAsync();
            Assert.True(response.IsSuccessStatusCode,$"{method} {path}: {(int)response.StatusCode} {text}");
            return text.Length==0?default:JsonDocument.Parse(text).RootElement;
        }
        var seen=0L;
        // The entries since the last call, oldest first. Every one has to name the owner unless a test says otherwise.
        async Task<string[]> New(string actor="Omar")
        {
            var page=JsonDocument.Parse(await client.GetStringAsync(Mine+"?limit=100")).RootElement.GetProperty("entries").EnumerateArray()
                .Where(e=>e.GetProperty("id").GetInt64()>seen).Reverse().ToArray();
            if(page.Length>0)seen=page[^1].GetProperty("id").GetInt64();
            Assert.All(page,e=>Assert.Equal(actor,e.GetProperty("actorName").GetString()??e.GetProperty("actorKind").GetString()));
            return page.Select(e=>string.Join('|',e.GetProperty("action").GetString(),e.GetProperty("outletName").GetString()??"-",
                e.GetProperty("subjectName").GetString()??"-")).ToArray();
        }
        async Task<string?> Change(string action,string field)=>(string?)await Sql("""
            SELECT (details->'changes'->@field)::text FROM hospitality_private.audit_event WHERE tenant_id=@t AND action=@action ORDER BY id DESC LIMIT 1
            """,("t",tenant),("action",action),("field",field));
        await New("database");

        // Menu
        var category=(await Save(HttpMethod.Post,"menu/categories",new {name="Starters"})).GetProperty("id").GetGuid();
        var station=(await Save(HttpMethod.Post,"kitchen-stations",new {name="Tandoor",outletId=north})).GetProperty("id").GetGuid();
        // The page sends back when the dish was last saved.
        string? savedAt=null;
        object Dish(decimal price,decimal half,Guid? halfId=null)=>new {categoryId=category,stationId=station,name="Paneer Tikka",dietaryType="veg",isAvailable=true,
            basePrice=price,costPrice=60,prepTimeMinutes=10,taxCategory="food",variants=new[]{new {name="Half",price=half,id=halfId}},expectedUpdatedAt=savedAt};
        var dish=await Save(HttpMethod.Post,"menu/items",Dish(180,100));
        Assert.Equal(["menu_category.added|-|Starters","kitchen_station.added|North|Tandoor","dish.added|-|Paneer Tikka","dish_size.added|-|Paneer Tikka · Half"],await New());
        var item=dish.GetProperty("id").GetGuid();
        var half=dish.GetProperty("variants")[0].GetProperty("id").GetGuid();
        savedAt=dish.GetProperty("updatedAt").GetString();

        savedAt=(await Save(HttpMethod.Put,$"menu/items/{item}",Dish(200,100,half))).GetProperty("updatedAt").GetString();
        Assert.Equal(["dish.changed|-|Paneer Tikka"],await New());
        Assert.Equal("[180.00, 200.00]",await Change("dish.changed","base_price"));
        savedAt=(await Save(HttpMethod.Put,$"menu/items/{item}",Dish(200,120,half))).GetProperty("updatedAt").GetString();
        Assert.Equal(["dish_size.changed|-|Paneer Tikka · Half"],await New());
        savedAt=(await Save(HttpMethod.Put,$"menu/items/{item}",Dish(200,120,half))).GetProperty("updatedAt").GetString();
        Assert.Empty(await New());
        await Save(HttpMethod.Put,$"menu/items/{item}/outlets/{south}",new {isEnabled=true,isAvailable=true,priceOverride=220});
        Assert.Equal(["outlet_dish.added|South|Paneer Tikka"],await New());
        await Save(HttpMethod.Put,$"menu/variants/{half}/outlet-pricing",new {priceOverride=130,isAvailable=true});
        await Save(HttpMethod.Delete,$"menu/variants/{half}/outlet-pricing");
        Assert.Equal(["outlet_size.added|North|Paneer Tikka · Half","outlet_size.removed|North|Paneer Tikka · Half"],await New());

        // Tax: only the rate that changed, and only at its own outlet.
        object Tax(int food)=>new {policies=new[]{
            new {taxCategory="food",treatment="intra_state",priceMode="inclusive",cgstBps=food,sgstBps=food,igstBps=0,isApproved=true},
            new {taxCategory="bar",treatment="intra_state",priceMode="inclusive",cgstBps=900,sgstBps=900,igstBps=0,isApproved=true}}};
        await Save(HttpMethod.Put,"setup/tax-policies",Tax(250));
        Assert.Equal(["tax.added|North|food","tax.added|North|bar"],await New());
        await Save(HttpMethod.Put,"setup/tax-policies",Tax(600));
        Assert.Equal(["tax.changed|North|food"],await New());
        Assert.Equal("[250, 600]",await Change("tax.changed","cgst_bps"));
        async Task<int> TaxEntriesAt(Guid outlet)=>JsonDocument.Parse(await client.GetStringAsync($"{Mine}?category=settings&search=tax%20food&outletId={outlet}"))
            .RootElement.GetProperty("entries").GetArrayLength();
        Assert.Equal((2,0),(await TaxEntriesAt(north),await TaxEntriesAt(south)));

        // The setup page saves everything at once. Only what differs is an entry.
        object Setup(string opens,string? closed)=>new {tradingName="Settings Test",city="Pune",outletName="North",gstScheme="regular",taxMode="inclusive",
            currency="INR",timezone="Asia/Kolkata",openTime=opens,closeTime="22:00",closures=closed is null?[]:new[]{new {closedOn=closed,reason="Holi"}}};
        await Save(HttpMethod.Put,"setup/outlet",Setup("10:00","2027-03-22"));
        Assert.Contains("opening_hours.changed|North|-",await New());
        await Save(HttpMethod.Put,"setup/outlet",Setup("11:00","2027-03-22"));
        Assert.Equal(["opening_hours.changed|North|-"],await New());
        Assert.Equal("[\"10:00 to 22:00\", \"11:00 to 22:00\"]",await Change("opening_hours.changed","monday"));
        await Save(HttpMethod.Put,"setup/outlet",Setup("11:00",null));
        Assert.Equal(["closed_day.removed|North|2027-03-22"],await New());

        // Restaurant-wide settings
        await Save(HttpMethod.Put,"billing-rules",new {roundToRupee=true,cashierDiscountLimitBps=1000,cashierDiscountCapMinor=20000});
        await Save(HttpMethod.Put,"loyalty-rules",new {enabled=true,spendPerPointMinor=20000,pointValueMinor=100,minRedeemPoints=50,maxRedeemBps=5000});
        await Save(HttpMethod.Put,"payment-preferences",new {cash=true,upi=false,debitCard=true,creditCard=true});
        await Save(HttpMethod.Put,"receipt-preferences",new {paperWidth=58,footer="Come again",showPayment=true});
        Assert.Equal(["bill_rules.changed|-|-","loyalty.changed|-|-","payment_methods.changed|-|-","receipt.changed|-|-"],await New());

        // Coupons, tags and the floor
        var coupon=(await Save(HttpMethod.Post,"billing/coupons",new {code="DIWALI10",kind="percentage",value=1000,minSubtotalMinor=50000})).GetProperty("id").GetGuid();
        await Save(HttpMethod.Post,$"billing/coupons/{coupon}/disable");
        var customerTag=(await Save(HttpMethod.Post,"customer-tags",new {name="Regular",kind="general"})).GetProperty("id").GetGuid();
        await Save(HttpMethod.Put,$"customer-tags/{customerTag}/discount",new {kind="percentage",value=500,minSubtotalMinor=0});
        var floor=await Save(HttpMethod.Post,"dining/areas",new {name="Hall"});
        var area=floor.GetProperty("areas")[0].GetProperty("id").GetGuid();
        floor=await Save(HttpMethod.Post,"dining/tables",new {areaId=area,label="T1",seats=4});
        var table=floor.GetProperty("areas")[0].GetProperty("tables")[0].GetProperty("id").GetGuid();
        await Save(HttpMethod.Put,"dining/qr",new {enabled=true});
        await Save(HttpMethod.Post,"dining/qr/codes");
        await Save(HttpMethod.Post,$"dining/qr/tables/{table}/replace");
        await Save(HttpMethod.Put,"live-tables/customer-capture",new {mode="off"});
        Assert.Equal(["coupon.added|North|DIWALI10","coupon.changed|North|DIWALI10","customer_tag.added|-|Regular","customer_tag.changed|-|Regular",
            "dining_area.added|North|Hall","dining_table.added|North|T1","qr_ordering.added|North|-","qr_code.replaced|North|T1","outlet.changed|North|North"],await New());

        Assert.Equal("[null, 500]",await Change("customer_tag.changed","discount_bps"));

        // Around the app: nobody is named, and the last person to use the app is not blamed.
        await Sql("UPDATE public.menu_items SET base_price=1 WHERE id=@item",("item",item));
        Assert.Equal(["dish.changed|-|Paneer Tikka"],await New("database"));

        await Save(HttpMethod.Post,"outlets",new {name="East"});
        await Save(HttpMethod.Delete,$"menu/items/{item}");
        await Save(HttpMethod.Delete,$"kitchen-stations/{station}");
        Assert.Equal(["outlet.added|East|East","dish.removed|-|Paneer Tikka","kitchen_station.removed|North|Tandoor"],await New());
    }

    [InventoryIntegrationFact]
    public async Task Reprints_are_recorded_and_repeats_are_counted_for_each_person()
    {
        var connection=Environment.GetEnvironmentVariable("HOS_LIVE_TEST_CONNECTION")??throw new InvalidOperationException("Disposable connection required.");
        await using var db=new NpgsqlConnection(connection);await db.OpenAsync();
        Guid tenant=Guid.NewGuid(),north=Guid.NewGuid(),south=Guid.NewGuid(),bill=Guid.NewGuid();
        Guid super=Guid.NewGuid(),owner=Guid.NewGuid(),cashier=Guid.NewGuid(),lead=Guid.NewGuid();
        async Task Sql(string sql,params (string,object)[] args)
        {
            await using var cmd=new NpgsqlCommand(sql,db);
            foreach(var (key,value) in args.Append(("tenant",tenant)).Append(("north",north)).Append(("south",south)))cmd.Parameters.AddWithValue(key,value);
            await cmd.ExecuteNonQueryAsync();
        }
        await Sql("""
            INSERT INTO public.tenants(id,name,slug) VALUES(@tenant,'Count Test',@slug);
            INSERT INTO public.outlets(id,tenant_id,name) VALUES(@north,@tenant,'North'),(@south,@tenant,'South');
            """,("slug","count-"+tenant.ToString("N")));
        foreach(var (user,name,role) in new[]{(super,"Sam",""),(owner,"Omar","owner"),(cashier,"Chitra","cashier"),(lead,"Lata","manager")})
            await Sql("""
                INSERT INTO auth.users(id,email) VALUES(@id,@email);
                INSERT INTO public.profiles(id,email,full_name) VALUES(@id,@email,@name) ON CONFLICT (id) DO UPDATE SET full_name=excluded.full_name;
                INSERT INTO public.platform_admins(user_id) SELECT @id WHERE @role='';
                INSERT INTO public.tenant_members(tenant_id,user_id,role) SELECT @tenant,@id,@role WHERE @role<>'';
                INSERT INTO public.staff_outlet_assignments(tenant_id,member_id,outlet_id) SELECT tenant_id,id,@north FROM public.tenant_members WHERE user_id=@id AND role NOT IN ('owner','admin');
                INSERT INTO public.tenant_permission_overrides(member_id,permission_key,allowed) SELECT id,'audit:read',true FROM public.tenant_members WHERE user_id=@id AND role='manager';
                """,("id",user),("email",user.ToString("N")+"@example.invalid"),("name",name),("role",role));
        // One plain paid bill, so its reprint has something to point at.
        await Sql("""
            INSERT INTO public.dining_sessions(id,tenant_id,outlet_id,guest_count,opened_by,billing_mode,service_mode,token_number,service_date,opening_operation_id)
            VALUES(@bill,@tenant,@north,1,@user,'session','takeaway',1,DATE '2026-12-24',@bill);
            INSERT INTO public.restaurant_orders(id,tenant_id,outlet_id,session_id,status,created_by) VALUES(@bill,@tenant,@north,@bill,'confirmed',@user);
            INSERT INTO public.session_bill_requests(id,tenant_id,outlet_id,session_id,operation_id,requested_by,revision) VALUES(@bill,@tenant,@north,@bill,@bill,@user,'one');
            INSERT INTO public.restaurant_bills(id,tenant_id,outlet_id,session_id,request_id,currency,bill_number,operation_id,request_hash,calculation_version,policy_snapshot,
              receipt_snapshot,subtotal_minor,discount_minor,service_minor,taxable_minor,tax_minor,rounding_minor,total_minor,issued_by)
            VALUES(@bill,@tenant,@north,@bill,@bill,'INR','CT-1',@bill,repeat('a',64),'fixture','{}','{}',10000,0,0,10000,0,0,10000,@user);
            """,("bill",bill),("user",cashier));
        // What staff did today, and one thing that was too long ago to count.
        async Task Did(Guid who,Guid outlet,string action,string details="{}",string kind="member",int daysAgo=0)=>await Sql("""
            SELECT hospitality_private.write_audit(CASE WHEN @action LIKE '%cancelled' OR @action LIKE 'table%' THEN 'orders' ELSE 'money' END,@action,@tenant,@outlet,@kind,@who,
                p_details=>@details::jsonb,p_at=>now()-make_interval(days=>@days))
            """,("who",who),("outlet",outlet),("action",action),("details",details),("kind",kind),("days",daysAgo));
        foreach(var _ in Enumerable.Range(0,3))await Did(cashier,north,"item.cancelled");
        await Did(cashier,south,"order.cancelled");
        await Did(cashier,north,"item.cancelled",daysAgo:20);
        await Did(cashier,north,"bill.discounted","""{"discountMinor":5000}""");
        await Did(cashier,north,"bill.discounted","""{"discountMinor":2550}""");
        await Did(lead,north,"refund.requested","""{"amountMinor":9000}""");
        await Did(owner,north,"refund.approved","""{"amountMinor":9000}""");
        await Did(owner,north,"table.moved");
        await Did(super,north,"item.cancelled",kind:"platform");

        await using var factory=new Factory(connection);
        using var client=factory.CreateClient(new WebApplicationFactoryClientOptions{BaseAddress=new Uri("https://localhost"),AllowAutoRedirect=false});
        async Task<HttpResponseMessage> Send(HttpMethod method,string path,Guid user,Guid? outlet=null)
        {
            var request=new HttpRequestMessage(method,path);
            request.Headers.Authorization=new AuthenticationHeaderValue("Bearer",Jwt(user,Guid.NewGuid().ToString()));
            if(user!=super)request.Headers.Add("X-Tenant-Id",tenant.ToString());
            if(outlet is Guid at)request.Headers.Add("X-Outlet-Id",at.ToString());
            return await client.SendAsync(request);
        }
        async Task<string[]> People(string path,Guid user)
        {
            var response=await Send(HttpMethod.Get,path,user);
            var text=await response.Content.ReadAsStringAsync();
            Assert.True(response.IsSuccessStatusCode,text);
            return JsonDocument.Parse(text).RootElement.EnumerateArray().Select(p=>string.Join('|',new[]{"name","cancelled","discounts","discountMinor",
                "corrections","correctionMinor","reprints"}.Select(key=>p.GetProperty(key).ToString()))).ToArray();
        }

        // A reprint names the person and the bill. A bill of another outlet, or one that isn't there, records nothing.
        string Reprint(Guid id)=>$"/api/tenants/current/billing/bills/{id}/reprints";
        Assert.Equal(HttpStatusCode.NoContent,(await Send(HttpMethod.Post,Reprint(bill),cashier,north)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent,(await Send(HttpMethod.Post,Reprint(bill),owner,south)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent,(await Send(HttpMethod.Post,Reprint(Guid.NewGuid()),cashier,north)).StatusCode);
        var printed=JsonDocument.Parse(await (await Send(HttpMethod.Get,Mine+"?category=money&search=reprinted",owner)).Content.ReadAsStringAsync())
            .RootElement.GetProperty("entries").EnumerateArray().ToArray();
        var entry=Assert.Single(printed);
        Assert.Equal(("Chitra","CT-1","North",10000L),(entry.GetProperty("actorName").GetString(),entry.GetProperty("subjectName").GetString(),
            entry.GetProperty("outletName").GetString(),entry.GetProperty("details").GetProperty("totalMinor").GetInt64()));

        // Most first. Ordinary work and approvals are not counted, and a restaurant is not told who on the platform team it was.
        Assert.Equal(["Chitra|4|2|7550|0|0|1","Lata|0|0|0|1|9000|0"],await People(Mine+"/people",owner));
        Assert.Equal(["Chitra|3|2|7550|0|0|1","Lata|0|0|0|1|9000|0"],await People(Mine+"/people",lead));
        Assert.Equal(["Chitra|1|0|0|0|0|0"],await People($"{Mine}/people?outletId={south}",owner));
        var from=DateOnly.FromDateTime(DateTime.UtcNow).AddDays(-25);
        Assert.Equal("Chitra|5|2|7550|0|0|1",(await People($"{Mine}/people?from={from:yyyy-MM-dd}",owner))[0]);
        Assert.Equal(["Chitra|4|2|7550|0|0|1","Lata|0|0|0|1|9000|0","Sam|1|0|0|0|0|0"],await People($"{All}/people?tenantId={tenant}",super));
        Assert.Equal(HttpStatusCode.BadRequest,(await Send(HttpMethod.Get,Mine+"/people?from=2026-02-02&to=2026-02-01",owner)).StatusCode);
    }

    [InventoryIntegrationFact]
    public async Task A_check_names_what_was_altered_and_downloads_are_recorded()
    {
        var connection=Environment.GetEnvironmentVariable("HOS_LIVE_TEST_CONNECTION")??throw new InvalidOperationException("Disposable connection required.");
        await using var db=new NpgsqlConnection(connection);await db.OpenAsync();
        Guid tenant=Guid.NewGuid(),north=Guid.NewGuid(),south=Guid.NewGuid();
        Guid super=Guid.NewGuid(),owner=Guid.NewGuid(),admin=Guid.NewGuid(),lead=Guid.NewGuid();
        async Task<object?> Sql(string sql,params (string,object)[] args)
        {
            await using var cmd=new NpgsqlCommand(sql,db);
            foreach(var (key,value) in args.Append(("tenant",tenant)).Append(("north",north)).Append(("south",south)))cmd.Parameters.AddWithValue(key,value);
            return await cmd.ExecuteScalarAsync();
        }
        await Sql("""
            INSERT INTO public.tenants(id,name,slug) VALUES(@tenant,'Seal Test',@slug);
            INSERT INTO public.outlets(id,tenant_id,name) VALUES(@north,@tenant,'North'),(@south,@tenant,'South');
            """,("slug","seal-"+tenant.ToString("N")));
        foreach(var (user,name,role) in new[]{(super,"Sam",""),(owner,"Omar","owner"),(admin,"Asha","admin"),(lead,"Lata","manager")})
            await Sql("""
                INSERT INTO auth.users(id,email) VALUES(@id,@email);
                INSERT INTO public.profiles(id,email,full_name) VALUES(@id,@email,@name) ON CONFLICT (id) DO UPDATE SET full_name=excluded.full_name;
                INSERT INTO public.platform_admins(user_id) SELECT @id WHERE @role='';
                INSERT INTO public.tenant_members(tenant_id,user_id,role) SELECT @tenant,@id,@role WHERE @role<>'';
                INSERT INTO public.staff_outlet_assignments(tenant_id,member_id,outlet_id) SELECT tenant_id,id,@north FROM public.tenant_members WHERE user_id=@id AND role='manager';
                INSERT INTO public.tenant_permission_overrides(member_id,permission_key,allowed) SELECT id,'audit:export',true FROM public.tenant_members WHERE user_id=@id AND role='manager';
                """,("id",user),("email",user.ToString("N")+"@example.invalid"),("name",name),("role",role));
        async Task<long> Did(Guid outlet)
        {
            await Sql("""
                SELECT hospitality_private.write_audit('money','refund.approved',@tenant,@outlet,'member',@owner,p_details=>'{"amountMinor":9000}')
                """,("outlet",outlet),("owner",owner));
            return (long)(await Sql("SELECT max(id) FROM hospitality_private.audit_event WHERE tenant_id=@tenant"))!;
        }
        var refund=await Did(north);
        await Did(south);

        var copies=new Copies();
        await using var factory=new Factory(connection,copies);
        using var client=factory.CreateClient(new WebApplicationFactoryClientOptions{BaseAddress=new Uri("https://localhost"),AllowAutoRedirect=false});
        async Task<(HttpStatusCode Status,JsonElement Body)> Post(string path,Guid user)
        {
            var request=new HttpRequestMessage(HttpMethod.Post,path);
            request.Headers.Authorization=new AuthenticationHeaderValue("Bearer",Jwt(user,Guid.NewGuid().ToString()));
            if(user!=super)request.Headers.Add("X-Tenant-Id",tenant.ToString());
            var response=await client.SendAsync(request);
            var text=await response.Content.ReadAsStringAsync();
            return (response.StatusCode,text.StartsWith('[')||text.StartsWith('{')?JsonDocument.Parse(text).RootElement:default);
        }
        // Each problem as its kind and entry, after checking that the count agrees.
        async Task<string[]> Check(string path,Guid user)
        {
            var (status,body)=await Post(path,user);
            Assert.True(status==HttpStatusCode.OK,body.ToString());
            var problems=body.GetProperty("problems").EnumerateArray().Select(p=>p.GetProperty("kind").GetString()+" "+p.GetProperty("entryId")).ToArray();
            Assert.Equal(problems.Length,body.GetProperty("problemCount").GetInt32());
            return problems;
        }
        async Task<string> Newest(string action)=>(string)(await Sql("""
            SELECT concat_ws('|',e.actor_name,e.outlet_name,e.details->>'rowCount',e.details->>'problems') FROM hospitality_private.audit_event e
            WHERE e.tenant_id=@tenant AND e.action=@action ORDER BY e.id DESC LIMIT 1
            """,("action",action))??"none");

        // Untouched: every entry is sealed and nothing is wrong. The check is itself an entry.
        Assert.Empty(await Check(Mine+"/check",owner));
        Assert.Equal("Omar|0",await Newest("log.checked"));
        Assert.Empty(await Check($"{All}/check?tenantId={tenant}",super));
        Assert.Equal(HttpStatusCode.Forbidden,(await Post(All+"/check",owner)).Status);
        Assert.Equal(HttpStatusCode.Forbidden,(await Post(Mine+"/check",lead)).Status);

        // One copy a day, and a check compares with it.
        using(var scope=factory.Services.CreateScope())
        {
            var seals=scope.ServiceProvider.GetRequiredService<IAuditSeals>();
            await seals.SealAsync();await seals.CopyTodayAsync();await seals.CopyTodayAsync();
        }
        var (day,marks)=Assert.Single(copies.Days);
        var mark=Assert.Single(marks,m=>m.Chain==tenant);
        var compared=(await Post(Mine+"/check",owner)).Body;
        Assert.Equal((day.ToString("yyyy-MM-dd"),0),(compared.GetProperty("newestCopy").GetString(),compared.GetProperty("problemCount").GetInt32()));
        copies.Down=true;
        var alone=(await Post(Mine+"/check",owner)).Body;
        Assert.True(alone.GetProperty("copiesOn").GetBoolean());
        Assert.False(alone.GetProperty("copiesRead").GetBoolean());
        copies.Down=false;

        // Someone with the owner's password takes the locks off, changes the amount and puts them back. The check names the entry.
        async Task Unlocked(string change)=>await Sql($$"""
            BEGIN;
            ALTER TABLE hospitality_private.audit_event DISABLE TRIGGER USER;ALTER TABLE hospitality_private.audit_seal DISABLE TRIGGER USER;
            ALTER TABLE hospitality_private.audit_seal_entry DISABLE TRIGGER USER;
            {{change}};
            DO $$ DECLARE lock record; BEGIN
                FOR lock IN SELECT tgrelid::regclass AS place,tgname FROM pg_trigger WHERE tgenabled='D' AND NOT tgisinternal LOOP
                    EXECUTE format('ALTER TABLE %s ENABLE ALWAYS TRIGGER %I',lock.place,lock.tgname);
                END LOOP;
            END $$;
            COMMIT;
            """,("refund",refund));
        await Unlocked("""UPDATE hospitality_private.audit_event SET details='{"amountMinor":100}' WHERE id=@refund""");
        Assert.Equal(["entry_changed "+refund],await Check(Mine+"/check",owner));
        Assert.Equal("Omar|1",await Newest("log.check_failed"));
        // They then throw every seal of the restaurant away, so that new ones fit. Only the copy still shows it.
        await Unlocked("DELETE FROM hospitality_private.audit_seal WHERE chain=@tenant;DELETE FROM hospitality_private.audit_seal_entry WHERE chain=@tenant");
        Assert.Equal(["copy_differs "],await Check(Mine+"/check",owner));
        copies.Days[day]=[mark with{Number=999}];
        Assert.Equal(["copy_differs "],await Check($"{All}/check?tenantId={tenant}",super));

        // The owner downloads everything. An admin needs the owner's leave first, and a manager gets their own outlet.
        var (_,rows)=await Post(Mine+"/export",owner);
        Assert.Equal(await Newest("log.exported"),$"Omar|{rows.GetArrayLength()}");
        Assert.Equal(HttpStatusCode.Forbidden,(await Post(Mine+"/export",admin)).Status);
        Assert.Equal(HttpStatusCode.Forbidden,(await Post(Mine+"/export",lead)).Status);
        await Sql("INSERT INTO public.tenant_permission_overrides(member_id,permission_key,allowed) SELECT id,'audit:read',true FROM public.tenant_members WHERE user_id=@lead",("lead",lead));
        var (_,own)=await Post(Mine+"/export?category=money",lead);
        Assert.Equal(refund,Assert.Single(own.EnumerateArray().ToArray()).GetProperty("id").GetInt64());
        Assert.Equal("Lata|1",await Newest("log.exported"));
        // The Super Admin's own download is in the restaurant's log too.
        Assert.Equal(2,(await Post($"{All}/export?tenantId={tenant}&category=money",super)).Body.GetArrayLength());
        Assert.Equal("Sam|2",await Newest("log.exported"));
        Assert.Equal(HttpStatusCode.BadRequest,(await Post(Mine+"/export?from=2026-02-02&to=2026-02-01",owner)).Status);
    }
}
