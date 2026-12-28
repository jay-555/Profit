using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using HospitalityOS.Api.Authorization;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

namespace HospitalityOS.Application.Tests;

/// <summary>Drives the till through the real HTTP pipeline, so the staff session handler is exercised too.</summary>
public sealed class StaffTillIntegrationTests
{
    private sealed class Factory(string connection,bool tills):WebApplicationFactory<Program>
    {
        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            builder.UseEnvironment("Testing");
            var settings=new Dictionary<string,string?>{
                ["Supabase:Url"]="https://fixture.invalid",["Supabase:Audience"]="authenticated",
                ["Supabase:JwtSecret"]="fixture-only-signing-key-never-use-in-production-123456789",
                ["Database:AutoMigrate"]="false",["ConnectionStrings:DefaultConnection"]=AppLogin.For(connection),
                ["SharedTill:Enabled"]=tills?"true":"false"
            };
            foreach(var entry in settings)builder.UseSetting(entry.Key,entry.Value);
            builder.ConfigureAppConfiguration((_,config)=>config.AddInMemoryCollection(settings));
        }
    }

    [InventoryIntegrationFact]
    public async Task A_till_lists_its_outlets_staff_signs_one_in_at_a_time_and_stops_when_removed()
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

        var tenant=Guid.NewGuid();var main=Guid.NewGuid();var terrace=Guid.NewGuid();var till=Guid.NewGuid();
        var token="till_"+StaffPinHandler.Secret();
        await Sql("""
            INSERT INTO public.tenants(id,name,slug) VALUES(@tenant,'Till Test',@slug);
            INSERT INTO public.outlets(id,tenant_id,name) VALUES(@main,@tenant,'Main'),(@terrace,@tenant,'Terrace');
            INSERT INTO hospitality_private.till(id,tenant_id,outlet_id,name,token_hash,created_by)
            VALUES(@till,@tenant,@main,'Front desk',@token,@tenant);
            """,("tenant",tenant),("slug","till-"+tenant.ToString("N")),("main",main),("terrace",terrace),("till",till),
            ("token",StaffPinHandler.Digest(token)));
        async Task<Guid> Staff(string code,string name,Guid outlet,bool temporary=false)
        {
            var user=Guid.NewGuid();
            return (Guid)(await Sql("""
                INSERT INTO auth.users(id,email) VALUES(@user,@email);
                INSERT INTO public.profiles(id,email,full_name) VALUES(@user,@email,@name) ON CONFLICT (id) DO UPDATE SET full_name=excluded.full_name;
                WITH member AS (INSERT INTO public.tenant_members(tenant_id,user_id,role) VALUES(@tenant,@user,'waiter') RETURNING id),
                assigned AS (INSERT INTO public.staff_outlet_assignments(tenant_id,member_id,outlet_id) SELECT @tenant,id,@outlet FROM member)
                INSERT INTO hospitality_private.staff_pin(member_id,tenant_id,employee_id,pin_hash,pairing_hash,temporary,changed_by)
                SELECT id,@tenant,@code,@pin,@pairing,@temporary,@user FROM member RETURNING member_id
                """,("user",user),("email",user.ToString("N")+"@example.invalid"),("name",name),("tenant",tenant),("outlet",outlet),
                ("code",code),("temporary",temporary),("pin",new PasswordHasher<string>().HashPassword("","739201")),
                ("pairing",StaffPinHandler.Digest("SETUP"+code))))!;
        }
        var asha=await Staff("W01","Asha",main);
        var ravi=await Staff("W02","Ravi",main);
        var newcomer=await Staff("W03","Meera",main,temporary:true);
        var elsewhere=await Staff("W04","Zoya",terrace);

        await using var factory=new Factory(connection,true);
        using var client=factory.CreateClient(new WebApplicationFactoryClientOptions{BaseAddress=new Uri("https://localhost"),AllowAutoRedirect=false});
        async Task<HttpResponseMessage> Send(HttpMethod method,string path,object? body=null,string? bearer=null,string? tillToken=null,Guid? outlet=null)
        {
            var request=new HttpRequestMessage(method,path){Content=body is null?null:JsonContent.Create(body)};
            if(tillToken is not null)request.Headers.Add("X-Till-Token",tillToken);
            if(bearer is not null)request.Headers.Authorization=new AuthenticationHeaderValue("Bearer",bearer);
            if(outlet is Guid o)request.Headers.Add("X-Outlet-Id",o.ToString());
            return await client.SendAsync(request);
        }
        static async Task<JsonElement> Json(HttpResponseMessage response)=>await response.Content.ReadFromJsonAsync<JsonElement>();

        var screen=await Json(await Send(HttpMethod.Get,"/api/tills/current",tillToken:token));
        Assert.Equal(["Asha","Meera","Ravi"],screen.GetProperty("staff").EnumerateArray().Select(s=>s.GetProperty("name").GetString()));
        var digits=screen.GetProperty("staff").EnumerateArray().ToDictionary(s=>s.GetProperty("name").GetString()!,
            s=>(s.GetProperty("pinDigits").GetInt32(),s.GetProperty("newPinDigits").ValueKind==JsonValueKind.Null?0:s.GetProperty("newPinDigits").GetInt32()));
        Assert.Equal((6,0),digits["Asha"]);
        Assert.Equal((6,4),digits["Meera"]);
        Assert.Equal(HttpStatusCode.Gone,(await Send(HttpMethod.Get,"/api/tills/current",tillToken:"till_wrong")).StatusCode);

        Task<HttpResponseMessage> SignIn(Guid member,string pin="739201",string? setup=null,string? newPin=null)=>
            Send(HttpMethod.Post,"/api/tills/sign-in",new {memberId=member,pin,setupCode=setup,newPin},tillToken:token);
        Assert.Equal(HttpStatusCode.BadRequest,(await SignIn(elsewhere)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest,(await SignIn(newcomer,newPin:"482915")).StatusCode);
        Assert.Equal(HttpStatusCode.OK,(await SignIn(newcomer,setup:"SETUPW03",newPin:"4829")).StatusCode);

        // Someone registered without a temporary PIN needs only the setup code and a PIN of their own.
        var unset=await Staff("W05","Kiran",main,temporary:true);
        await Sql("UPDATE hospitality_private.staff_pin SET pin_hash='' WHERE member_id=@id",("id",unset));
        var kiran=(await Json(await Send(HttpMethod.Get,"/api/tills/current",tillToken:token))).GetProperty("staff").EnumerateArray().Single(s=>s.GetProperty("name").GetString()=="Kiran");
        Assert.False(kiran.GetProperty("hasPin").GetBoolean());
        Task<HttpResponseMessage> Choose(string? setup,string? newPin)=>
            Send(HttpMethod.Post,"/api/tills/sign-in",new {memberId=unset,setupCode=setup,newPin},tillToken:token);
        Assert.Equal(HttpStatusCode.BadRequest,(await Choose(null,"4829")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest,(await Choose("SETUPW05",null)).StatusCode);
        Assert.Equal(HttpStatusCode.OK,(await Choose("SETUPW05","4829")).StatusCode);

        var first=(await Json(await SignIn(asha))).GetProperty("token").GetString()!;
        Assert.StartsWith("argon2id$",(string)(await Sql("SELECT pin_hash FROM hospitality_private.staff_pin WHERE member_id=@id",("id",asha)))!);
        // A change of own PIN proves the session is alive without needing any other data.
        async Task<HttpStatusCode> Probe(string session,Guid? outlet=null)=>
            (await Send(HttpMethod.Post,"/api/staff-pin/my-pin",new {currentPin="000000",newPin="582931"},session,outlet:outlet)).StatusCode;
        Assert.Equal(HttpStatusCode.BadRequest,await Probe(first,main));
        var second=(await Json(await SignIn(ravi))).GetProperty("token").GetString()!;
        Assert.Equal(HttpStatusCode.Unauthorized,await Probe(first));
        Assert.Equal(HttpStatusCode.BadRequest,await Probe(second));

        await using(var off=new Factory(connection,false))
        {
            using var switched=off.CreateClient(new WebApplicationFactoryClientOptions{BaseAddress=new Uri("https://localhost")});
            var request=new HttpRequestMessage(HttpMethod.Get,"/api/tills/current");
            request.Headers.Add("X-Till-Token",token);
            Assert.Equal(HttpStatusCode.NotFound,(await switched.SendAsync(request)).StatusCode);
            var session=new HttpRequestMessage(HttpMethod.Post,"/api/staff-pin/my-pin"){Content=JsonContent.Create(new {currentPin="000000",newPin="582931"})};
            session.Headers.Authorization=new AuthenticationHeaderValue("Bearer",second);
            Assert.Equal(HttpStatusCode.Unauthorized,(await switched.SendAsync(session)).StatusCode);
        }

        await Sql("DELETE FROM hospitality_private.till WHERE id=@till",("till",till));
        Assert.Equal(HttpStatusCode.Unauthorized,await Probe(second));
        Assert.Equal(HttpStatusCode.Gone,(await SignIn(asha)).StatusCode);
    }
}
