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

public sealed class EmployeeHttpSecurityTests
{
    private const string Secret="fixture-only-signing-key-never-use-in-production-123456789";
    private const string Root="/api/tenants/current/members/invitations";
    private sealed class Factory(string connection,bool enabled):WebApplicationFactory<Program>
    {
        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            builder.UseEnvironment("Testing");
            var settings=new Dictionary<string,string?>{
                ["Supabase:Url"]="https://fixture.invalid",
                ["Supabase:Audience"]="authenticated",
                ["Supabase:JwtSecret"]=Secret,
                ["Database:AutoMigrate"]="false",
                ["ConnectionStrings:DefaultConnection"]=AppLogin.For(connection),
                ["EmployeeInvitations:IntentEnabled"]=enabled.ToString(),
                ["EmployeeInvitations:AcceptanceEnabled"]=enabled.ToString(),
                ["EmployeeInvitations:DeliveryEnabled"]="false"
            };
            foreach(var entry in settings)builder.UseSetting(entry.Key,entry.Value);
            builder.ConfigureAppConfiguration((_,config)=>config.AddInMemoryCollection(settings));
        }
    }
    private static string Token(Guid user,bool expired=false)
    {
        var now=DateTime.UtcNow;
        return new JwtSecurityTokenHandler().WriteToken(new JwtSecurityToken(
            "https://fixture.invalid/auth/v1","authenticated",
            new[]{new Claim("sub",user.ToString()),new Claim("role","authenticated")},
            now.AddMinutes(-20),now.AddMinutes(expired?-10:10),
            new SigningCredentials(new SymmetricSecurityKey(Encoding.UTF8.GetBytes(Secret)),SecurityAlgorithms.HmacSha256)));
    }
    [InventoryIntegrationFact]
    public async Task EmployeeHttpAuthorizationAndRevocation()
    {
        var connection=Environment.GetEnvironmentVariable("HOS_LIVE_TEST_CONNECTION")??throw new InvalidOperationException("Disposable database required.");
        await using var db=new NpgsqlConnection(connection);await db.OpenAsync();
        async Task<object?> Sql(string sql,params (string,object)[] args)
        {
            await using var cmd=new NpgsqlCommand(sql,db);
            foreach(var (key,value) in args)cmd.Parameters.AddWithValue(key,value);
            return await cmd.ExecuteScalarAsync();
        }
        Assert.Equal("YES",await Sql("SELECT current_setting('hospitalityos.disposable',true)"));
        var tenant=Guid.NewGuid();var other=Guid.NewGuid();var owner=Guid.NewGuid();var staff=Guid.NewGuid();var recipient=Guid.NewGuid();var outsider=Guid.NewGuid();
        var email=recipient.ToString("N")+"@example.invalid";
        foreach(var user in new[]{owner,staff,recipient,outsider})
            await Sql("INSERT INTO auth.users(id,email,email_confirmed_at,encrypted_password) VALUES(@id,@email,now(),'fixture')",("id",user),("email",user.ToString("N")+"@example.invalid"));
        await Sql("""
            INSERT INTO public.tenants(id,name,slug) VALUES(@tenant,'Employee HTTP',@slug),(@other,'Other HTTP',@otherSlug);
            INSERT INTO public.tenant_members(tenant_id,user_id,role) VALUES(@tenant,@owner,'owner'),(@tenant,@staff,'staff'),(@other,@outsider,'owner');
            """,("tenant",tenant),("other",other),("slug","http-"+tenant.ToString("N")),("otherSlug","http-"+other.ToString("N")),("owner",owner),("staff",staff),("outsider",outsider));
        var role=(Guid)(await Sql("SELECT id FROM public.tenant_roles WHERE tenant_id=@tenant AND role_key='staff'",("tenant",tenant)))!;
        var ownerRole=(Guid)(await Sql("SELECT id FROM public.tenant_roles WHERE tenant_id=@tenant AND role_key='owner'",("tenant",tenant)))!;
        using var factory=new Factory(connection,true);
        using var client=factory.CreateClient(new WebApplicationFactoryClientOptions{BaseAddress=new Uri("https://localhost"),AllowAutoRedirect=false});
        async Task<JsonElement> Request(HttpClient c,HttpMethod method,string path,int expected,Guid? actor=null,Guid? scope=null,object? body=null,bool expired=false)
        {
            using var request=new HttpRequestMessage(method,path);
            if(actor.HasValue)request.Headers.Authorization=new AuthenticationHeaderValue("Bearer",Token(actor.Value,expired));
            if(scope.HasValue)request.Headers.Add("X-Tenant-Id",scope.Value.ToString());
            if(body is not null)request.Content=JsonContent.Create(body);
            using var response=await c.SendAsync(request);
            var raw=await response.Content.ReadAsStringAsync();
            Assert.True((int)response.StatusCode==expected,$"{method} {path}: expected {expected}, got {(int)response.StatusCode}: {raw}");
            if(string.IsNullOrWhiteSpace(raw))return default;
            using var json=JsonDocument.Parse(raw);return json.RootElement.Clone();
        }
        object Body(Guid id)=>new {fullName="Employee",email,roleId=id,outletIds=Array.Empty<Guid>(),operationId=Guid.NewGuid()};
        await Request(client,HttpMethod.Get,Root,401);
        await Request(client,HttpMethod.Get,Root,401,owner,tenant,expired:true);
        await Request(client,HttpMethod.Get,Root,403,owner);
        await Request(client,HttpMethod.Get,Root,403,outsider,tenant);
        await Request(client,HttpMethod.Post,Root,403,staff,tenant,Body(role));
        // Verify a short-lived permission grant and revocation with the same signed identity.
        await Sql("""
            INSERT INTO public.tenant_permission_overrides(member_id,permission_key,allowed,expires_at)
            SELECT id,'members:manage',true,clock_timestamp()+interval '5 minutes'
            FROM public.tenant_members WHERE tenant_id=@tenant AND user_id=@staff
            """,("tenant",tenant),("staff",staff));
        await Request(client,HttpMethod.Get,Root,200,staff,tenant);
        await Sql("""
            UPDATE public.tenant_permission_overrides SET expires_at=clock_timestamp()-interval '1 minute'
            WHERE member_id IN (SELECT id FROM public.tenant_members WHERE tenant_id=@tenant AND user_id=@staff)
            AND permission_key='members:manage'
            """,("tenant",tenant),("staff",staff));
        await Request(client,HttpMethod.Get,Root,403,staff,tenant);
        await Request(client,HttpMethod.Post,Root,403,owner,tenant,Body(ownerRole));
        using(var disabledFactory=new Factory(connection,false))
        using(var disabled=disabledFactory.CreateClient(new WebApplicationFactoryClientOptions{BaseAddress=new Uri("https://localhost")}))
            await Request(disabled,HttpMethod.Post,Root,503,owner,tenant,Body(role));
        var created=await Request(client,HttpMethod.Post,Root,201,owner,tenant,Body(role));
        var id=created.GetProperty("id").GetGuid();
        var version=created.GetProperty("version").GetInt64();
        await Request(client,HttpMethod.Post,Root+"/"+id+"/send",503,owner,tenant,new {version});
        await Request(client,HttpMethod.Post,Root+"/"+id+"/cancel",409,owner,tenant,new {version=version+1});
        await Request(client,HttpMethod.Get,Root+"/"+id+"/history",404,outsider,other);
        // Test-only provider outcome: do not contact Supabase or send email.
        await Sql("UPDATE hospitality_private.staff_invitations SET state='invited',delivery_state='sent',resolved_user_id=@recipient WHERE id=@id",("recipient",recipient),("id",id));
        var accept="/api/staff/invitations/"+id;
        await Request(client,HttpMethod.Get,accept,401);
        await Request(client,HttpMethod.Get,accept,404,outsider);
        await Request(client,HttpMethod.Get,accept,200,recipient);
        await Request(client,HttpMethod.Post,accept+"/accept",409,recipient,body:new {version=version+1});
        var accepted=await Request(client,HttpMethod.Post,accept+"/accept",200,recipient,body:new {version});
        var member=accepted.GetProperty("memberId").GetGuid();
        var history="/api/tenants/current/members/"+member+"/employee-details/history";
        await Request(client,HttpMethod.Get,history,200,owner,tenant);
        await Request(client,HttpMethod.Get,history,404,outsider,other);
        await Request(client,HttpMethod.Get,history,403,recipient,tenant);
        await Sql("UPDATE public.tenant_members SET is_active=false WHERE tenant_id=@tenant AND user_id=@recipient",("tenant",tenant),("recipient",recipient));
        await Request(client,HttpMethod.Post,accept+"/accept",409,recipient,body:new {version});
        await Sql("UPDATE public.tenant_members SET is_active=false WHERE tenant_id=@tenant AND user_id=@owner",("tenant",tenant),("owner",owner));
        await Request(client,HttpMethod.Get,Root,403,owner,tenant);
    }
}
