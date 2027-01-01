using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text;
using System.Text.Json;
using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Tenancy;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.IdentityModel.Tokens;
using Npgsql;
using Xunit;

namespace HospitalityOS.Application.Tests;

/// <summary>Sign-in history and "sign out everywhere", through the real HTTP pipeline.</summary>
public sealed class SignInHistoryIntegrationTests
{
    private const string Key="fixture-only-signing-key-never-use-in-production-123456789";

    private sealed class Factory(string connection):WebApplicationFactory<Program>
    {
        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            builder.UseEnvironment("Testing");
            var settings=new Dictionary<string,string?>{
                ["Supabase:Url"]="https://fixture.invalid",["Supabase:Audience"]="authenticated",["Supabase:JwtSecret"]=Key,
                ["Database:AutoMigrate"]="false",["ConnectionStrings:DefaultConnection"]=AppLogin.For(connection)
            };
            foreach(var entry in settings)builder.UseSetting(entry.Key,entry.Value);
            builder.ConfigureAppConfiguration((_,config)=>config.AddInMemoryCollection(settings));
        }
    }

    private static string Jwt(Guid user,string session,DateTime issued,string level="aal1",string method="password")=>new JwtSecurityTokenHandler().WriteToken(new JwtSecurityToken(
        issuer:"https://fixture.invalid/auth/v1",audience:"authenticated",
        claims:[new Claim("sub",user.ToString()),new Claim("role","authenticated"),new Claim("session_id",session),new Claim("aal",level),
            new Claim("amr",$$"""[{"method":"{{method}}","timestamp":1}]""",JsonClaimValueTypes.JsonArray),
            new Claim("iat",new DateTimeOffset(issued).ToUnixTimeSeconds().ToString(),ClaimValueTypes.Integer64)],
        notBefore:DateTime.UtcNow.AddMinutes(-5),expires:DateTime.UtcNow.AddMinutes(10),
        signingCredentials:new SigningCredentials(new SymmetricSecurityKey(Encoding.UTF8.GetBytes(Key)),SecurityAlgorithms.HmacSha256)));

    [InventoryIntegrationFact]
    public async Task Sign_ins_wrong_tries_and_lockouts_are_listed_and_sign_out_everywhere_ends_access()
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

        var tenant=Guid.NewGuid();var outlet=Guid.NewGuid();var owner=Guid.NewGuid();var waiter=Guid.NewGuid();
        var device=StaffPinHandler.Secret();var code="H"+tenant.ToString("N")[..8].ToUpperInvariant();
        await Sql("""
            INSERT INTO public.tenants(id,name,slug) VALUES(@tenant,'History Test',@slug);
            INSERT INTO public.outlets(id,tenant_id,name) VALUES(@outlet,@tenant,'Main');
            INSERT INTO auth.users(id,email) VALUES(@owner,@ownerEmail),(@waiter,@waiterEmail);
            INSERT INTO public.profiles(id,email,full_name) VALUES(@owner,@ownerEmail,'Omar'),(@waiter,@waiterEmail,'Asha')
            ON CONFLICT (id) DO UPDATE SET full_name=excluded.full_name;
            INSERT INTO public.tenant_members(tenant_id,user_id,role) VALUES(@tenant,@owner,'owner');
            """,("tenant",tenant),("slug","history-"+tenant.ToString("N")),("outlet",outlet),("owner",owner),("waiter",waiter),
            ("ownerEmail",owner.ToString("N")+"@example.invalid"),("waiterEmail",waiter.ToString("N")+"@example.invalid"));
        var member=(Guid)(await Sql("""
            WITH member AS (INSERT INTO public.tenant_members(tenant_id,user_id,role) VALUES(@tenant,@waiter,'waiter') RETURNING id),
            assigned AS (INSERT INTO public.staff_outlet_assignments(tenant_id,member_id,outlet_id) SELECT @tenant,id,@outlet FROM member),
            account AS (INSERT INTO hospitality_private.staff_pin(member_id,tenant_id,employee_id,pin_hash,pairing_hash,temporary,changed_by)
                SELECT id,@tenant,@code,@pin,@pairing,false,@waiter FROM member RETURNING member_id)
            INSERT INTO hospitality_private.staff_device(member_id,device_hash) SELECT member_id,@device FROM account RETURNING member_id
            """,("tenant",tenant),("waiter",waiter),("outlet",outlet),("code",code),
            ("pin",new PasswordHasher<string>().HashPassword("","739201")),
            ("pairing",StaffPinHandler.Digest("spent"+code)),("device",StaffPinHandler.Digest(device))))!;

        await using var factory=new Factory(connection);
        using var client=factory.CreateClient(new WebApplicationFactoryClientOptions{BaseAddress=new Uri("https://localhost"),AllowAutoRedirect=false});
        async Task<HttpResponseMessage> Send(HttpMethod method,string path,string? bearer=null,object? body=null)
        {
            var request=new HttpRequestMessage(method,path){Content=body is null?null:JsonContent.Create(body)};
            if(bearer is not null)
            {
                request.Headers.Authorization=new AuthenticationHeaderValue("Bearer",bearer);
                request.Headers.Add("X-Tenant-Id",tenant.ToString());
            }
            return await client.SendAsync(request);
        }
        Task<HttpResponseMessage> PinSignIn(string pin)=>Send(HttpMethod.Post,"/api/staff-pin/login",body:new {employeeId=code,pin,device});

        for(var i=0;i<5;i++)Assert.Equal(HttpStatusCode.BadRequest,(await PinSignIn("000001")).StatusCode);
        await Sql("UPDATE hospitality_private.staff_pin SET locked_until=NULL WHERE member_id=@member",("member",member));
        var signedIn=await PinSignIn("739201");
        Assert.Equal(HttpStatusCode.OK,signedIn.StatusCode);
        var staff=(await signedIn.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("token").GetString()!;

        using(var scope=factory.Services.CreateScope())
            Assert.Null(await scope.ServiceProvider.GetRequiredService<IApprovalPinVerifier>().VerifyAsync(tenant,code,"000002",default));

        var session=Guid.NewGuid().ToString();
        var ownerToken=Jwt(owner,session,DateTime.UtcNow.AddMinutes(-1));
        Assert.Equal(HttpStatusCode.NoContent,(await Send(HttpMethod.Post,"/api/sign-ins",ownerToken)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent,(await Send(HttpMethod.Post,"/api/sign-ins",ownerToken)).StatusCode);

        var withPasskey=Jwt(owner,Guid.NewGuid().ToString(),DateTime.UtcNow.AddMinutes(-1),method:"passkey");
        Assert.Equal(HttpStatusCode.NoContent,(await Send(HttpMethod.Post,"/api/sign-ins",withPasskey)).StatusCode);

        async Task<List<(string Kind,string Method,string? Outlet)>> History(string query="")
        {
            var response=await Send(HttpMethod.Get,"/api/sign-ins"+query,ownerToken);
            Assert.Equal(HttpStatusCode.OK,response.StatusCode);
            var text=await response.Content.ReadAsStringAsync();
            Assert.DoesNotContain("739201",text);
            Assert.DoesNotContain("000001",text);
            return JsonDocument.Parse(text).RootElement.EnumerateArray().Select(e=>(e.GetProperty("kind").GetString()!,
                e.GetProperty("method").GetString()!,e.GetProperty("outlet").GetString())).ToList();
        }
        var rows=await History();
        Assert.Equal(5,rows.Count(r=>r.Kind=="wrong_pin"));
        Assert.Single(rows,r=>r.Kind=="locked");
        Assert.Single(rows,r=>r is {Kind:"signed_in",Method:"pin",Outlet:"Main"});
        Assert.Single(rows,r=>r is {Kind:"signed_in",Method:"password"});
        Assert.Single(rows,r=>r is {Kind:"signed_in",Method:"account"});
        Assert.Single(rows,r=>r.Kind=="approval_wrong");
        Assert.DoesNotContain(await History("?memberId="+member),r=>r.Method=="password");

        // Staff may not read the history.
        Assert.Equal(HttpStatusCode.Forbidden,(await Send(HttpMethod.Get,"/api/sign-ins",staff)).StatusCode);

        // The owner ends the waiter's sign-ins. The paired device stays.
        Assert.Equal(HttpStatusCode.NoContent,(await Send(HttpMethod.Post,$"/api/staff-pin/{member}/sign-out",ownerToken)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized,(await Send(HttpMethod.Post,"/api/staff-pin/logout",staff)).StatusCode);
        Assert.Contains(await History(),r=>r.Kind=="signed_out");
        var again=await PinSignIn("739201");
        Assert.Equal(HttpStatusCode.OK,again.StatusCode);
        staff=(await again.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("token").GetString()!;
        Assert.Equal(HttpStatusCode.NoContent,(await Send(HttpMethod.Post,"/api/staff-pin/sign-out-everywhere",staff)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized,(await Send(HttpMethod.Post,"/api/staff-pin/logout",staff)).StatusCode);

        // With the second step on, a password-only session reads but can't change who gets in.
        var strong=Jwt(owner,Guid.NewGuid().ToString(),DateTime.UtcNow,"aal2");
        Assert.Equal(HttpStatusCode.Forbidden,(await Send(HttpMethod.Put,"/api/second-step",ownerToken,new {enabled=true})).StatusCode);
        Assert.Equal(HttpStatusCode.OK,(await Send(HttpMethod.Put,"/api/second-step",strong,new {enabled=true})).StatusCode);
        var refused=await Send(HttpMethod.Post,$"/api/staff-pin/{member}/device-code",ownerToken);
        Assert.Equal(HttpStatusCode.Forbidden,refused.StatusCode);
        Assert.Equal("second_step_required",(await refused.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("errorCode").GetString());
        Assert.Equal(HttpStatusCode.Forbidden,(await Send(HttpMethod.Delete,$"/api/tenants/current/members/{member}",ownerToken)).StatusCode);
        Assert.Equal(HttpStatusCode.OK,(await Send(HttpMethod.Get,"/api/sign-ins",ownerToken)).StatusCode);
        Assert.Equal(HttpStatusCode.OK,(await Send(HttpMethod.Post,$"/api/staff-pin/{member}/device-code",strong)).StatusCode);
        // Only someone who has entered the code can switch it off again.
        Assert.Equal(HttpStatusCode.Forbidden,(await Send(HttpMethod.Put,"/api/second-step",ownerToken,new {enabled=false})).StatusCode);
        Assert.Equal(HttpStatusCode.OK,(await Send(HttpMethod.Put,"/api/second-step",strong,new {enabled=false})).StatusCode);
        Assert.Equal(HttpStatusCode.OK,(await Send(HttpMethod.Post,$"/api/staff-pin/{member}/device-code",ownerToken)).StatusCode);
        Assert.Contains(await History(),r=>r.Kind=="second_step_on");

        // The owner signs out everywhere: passes issued before then stop working, new ones work.
        Assert.Equal(HttpStatusCode.NoContent,(await Send(HttpMethod.Post,"/api/sign-ins/sign-out-everywhere",ownerToken)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized,(await Send(HttpMethod.Get,"/api/sign-ins",ownerToken)).StatusCode);
        var fresh=Jwt(owner,Guid.NewGuid().ToString(),DateTime.UtcNow.AddSeconds(5));
        Assert.Equal(HttpStatusCode.OK,(await Send(HttpMethod.Get,"/api/sign-ins",fresh)).StatusCode);
    }
}
