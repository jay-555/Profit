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

/// <summary>The Super Admin's feature switches for one restaurant admin, through the real HTTP pipeline.</summary>
public sealed class AdminFeatureAccessIntegrationTests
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

    private static string Jwt(Guid user)=>new JwtSecurityTokenHandler().WriteToken(new JwtSecurityToken(
        issuer:"https://fixture.invalid/auth/v1",audience:"authenticated",
        claims:[new Claim("sub",user.ToString()),new Claim("role","authenticated"),new Claim("session_id",Guid.NewGuid().ToString()),new Claim("aal","aal1"),
            new Claim("iat",DateTimeOffset.UtcNow.ToUnixTimeSeconds().ToString(),ClaimValueTypes.Integer64)],
        notBefore:DateTime.UtcNow.AddMinutes(-5),expires:DateTime.UtcNow.AddMinutes(10),
        signingCredentials:new SigningCredentials(new SymmetricSecurityKey(Encoding.UTF8.GetBytes(Key)),SecurityAlgorithms.HmacSha256)));

    [InventoryIntegrationFact]
    public async Task A_super_admin_limits_owners_and_admins_and_the_restaurant_cannot_undo_it()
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

        var tenant=Guid.NewGuid();var outlet=Guid.NewGuid();
        Guid super=Guid.NewGuid(),owner=Guid.NewGuid(),admin=Guid.NewGuid(),viewer=Guid.NewGuid();
        foreach(var user in new[]{super,owner,admin,viewer})
            await Sql("""
                INSERT INTO auth.users(id,email) VALUES(@id,@email);
                INSERT INTO public.profiles(id,email) VALUES(@id,@email) ON CONFLICT (id) DO NOTHING;
                """,("id",user),("email",user.ToString("N")+"@example.invalid"));
        await Sql("""
            INSERT INTO public.platform_admins(user_id) VALUES(@super);
            INSERT INTO public.tenants(id,name,slug) VALUES(@tenant,'Access Test',@slug);
            INSERT INTO public.outlets(id,tenant_id,name) VALUES(@outlet,@tenant,'Main');
            """,("super",super),("tenant",tenant),("slug","access-"+tenant.ToString("N")),("outlet",outlet));
        async Task<Guid> Join(Guid user,string role)=>(Guid)(await Sql(
            "INSERT INTO public.tenant_members(tenant_id,user_id,role) VALUES(@tenant,@user,@role) RETURNING id",
            ("tenant",tenant),("user",user),("role",role)))!;
        var ownerMember=await Join(owner,"owner");
        var adminMember=await Join(admin,"admin");
        var viewerMember=await Join(viewer,"viewer");

        await using var factory=new Factory(connection);
        using var client=factory.CreateClient(new WebApplicationFactoryClientOptions{BaseAddress=new Uri("https://localhost"),AllowAutoRedirect=false});
        async Task<HttpResponseMessage> Send(HttpMethod method,string path,Guid user,object? body=null,Guid? at=null)
        {
            var request=new HttpRequestMessage(method,path){Content=body is null?null:JsonContent.Create(body)};
            request.Headers.Authorization=new AuthenticationHeaderValue("Bearer",Jwt(user));
            if(user!=super)request.Headers.Add("X-Tenant-Id",tenant.ToString());
            if(at is not null)request.Headers.Add("X-Outlet-Id",at.ToString());
            return await client.SendAsync(request);
        }
        async Task<HttpStatusCode> Get(string path,Guid user)=>(await Send(HttpMethod.Get,"/api/tenants/current/"+path,user)).StatusCode;
        string Access(Guid member)=>$"/api/admin/restaurants/admins/{member}/access";
        async Task<JsonElement> Set(Guid member,Dictionary<string,bool> changes,string? reason=null)
        {
            var response=await Send(HttpMethod.Put,Access(member),super,new {changes,reason});
            Assert.True(response.IsSuccessStatusCode,await response.Content.ReadAsStringAsync());
            return await response.Content.ReadFromJsonAsync<JsonElement>();
        }
        static string[] Strings(JsonElement list)=>list.EnumerateArray().Select(x=>x.GetString()!).ToArray();

        // Before any decision the owner has everything.
        Assert.Equal(HttpStatusCode.OK,await Get("inventory/items",owner));
        Assert.Equal(HttpStatusCode.OK,await Get("members",owner));

        // Only a Super Admin can read or change it, and only for a real admin and a real switch.
        Assert.Equal(HttpStatusCode.Forbidden,(await Send(HttpMethod.Get,Access(ownerMember),owner)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden,(await Send(HttpMethod.Put,Access(adminMember),owner,new {changes=new Dictionary<string,bool>{["inventory:read"]=false}})).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound,(await Send(HttpMethod.Get,Access(viewerMember),super)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound,(await Send(HttpMethod.Put,Access(viewerMember),super,new {changes=new Dictionary<string,bool>{["inventory:read"]=false}})).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest,(await Send(HttpMethod.Put,Access(ownerMember),super,new {changes=new Dictionary<string,bool>{["tenant:read"]=false}})).StatusCode);

        // An owner loses a feature at once, keeps the rest, and the change is recorded.
        var saved=await Set(ownerMember,new(){["inventory:read"]=false,["inventory:manage"]=false,["tenant:manage"]=false,["roles:manage"]=false},"  Trial plan ");
        Assert.True(saved.GetProperty("onlyActiveOwner").GetBoolean());
        Assert.DoesNotContain("inventory:read",Strings(saved.GetProperty("admin").GetProperty("permissions")));
        var entry=Assert.Single(saved.GetProperty("history").EnumerateArray());
        Assert.Equal("Trial plan",entry.GetProperty("reason").GetString());
        Assert.Equal(["inventory:manage","inventory:read","roles:manage","tenant:manage"],Strings(entry.GetProperty("turnedOff")));
        Assert.Equal(HttpStatusCode.Forbidden,await Get("inventory/items",owner));
        Assert.Equal(HttpStatusCode.OK,await Get("members",owner));
        Assert.Equal(HttpStatusCode.OK,await Get("inventory/items",admin));

        // Setup covers outlets for an owner; an admin still changes them through the menu, as before.
        object outletBody=new {name="Main",code="M1",isActive=true};
        Assert.Equal(HttpStatusCode.Forbidden,(await Send(HttpMethod.Put,"/api/tenants/current/outlets/"+outlet,owner,outletBody)).StatusCode);
        Assert.Equal(HttpStatusCode.OK,(await Send(HttpMethod.Put,"/api/tenants/current/outlets/"+outlet,admin,outletBody)).StatusCode);

        // A limited owner can't hand out what they lack, but can still switch a fuller account off.
        var members="/api/tenants/current/members/";
        Assert.Equal(HttpStatusCode.Forbidden,(await Send(HttpMethod.Patch,members+viewerMember,owner,new {role="admin",isActive=true})).StatusCode);
        Assert.Equal(HttpStatusCode.OK,(await Send(HttpMethod.Patch,members+adminMember,owner,new {role="admin",isActive=false})).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden,(await Send(HttpMethod.Patch,members+adminMember,owner,new {role="admin",isActive=true})).StatusCode);
        await Sql("UPDATE public.tenant_members SET is_active=true WHERE id=@id",("id",adminMember));

        object OutletRole(string role)=>new {assignments=new[]{new {outletId=outlet,roleKey=role}}};
        Assert.Equal(HttpStatusCode.Forbidden,(await Send(HttpMethod.Put,members+viewerMember+"/outlets",owner,OutletRole("admin"))).StatusCode);
        Assert.Equal(HttpStatusCode.OK,(await Send(HttpMethod.Put,members+viewerMember+"/outlets",owner,OutletRole("waiter"))).StatusCode);

        // Setup works on its own: whoever has it reads and changes its settings with Menu, Bills and Floor off.
        await Set(ownerMember,new(){["tenant:manage"]=true,["menu:read"]=false,["menu:manage"]=false,["billing:read"]=false,["tables:read"]=false,["tables:manage"]=false});
        Assert.Equal(HttpStatusCode.OK,(await Send(HttpMethod.Put,"/api/tenants/current/outlets/"+outlet,owner,outletBody)).StatusCode);
        foreach(var setting in new[]{"outlets","billing-rules","loyalty-rules","setup/tax-policies","live-tables/customer-capture"})
            Assert.Equal((setting,HttpStatusCode.OK),(setting,(await Send(HttpMethod.Get,"/api/tenants/current/"+setting,owner,null,outlet)).StatusCode));
        Assert.Equal(HttpStatusCode.Forbidden,await Get("menu/items",owner));
        await Set(ownerMember,new(){["tenant:manage"]=false,["menu:read"]=true,["menu:manage"]=true,["billing:read"]=true,["tables:read"]=true,["tables:manage"]=true});

        // Removing an admin and adding them again keeps their limits and history.
        await Set(adminMember,new(){["menu:manage"]=false,["tenant:manage"]=true});
        await Sql("DELETE FROM public.tenant_members WHERE id=@id",("id",adminMember));
        adminMember=await Join(admin,"admin");
        var again=await (await Send(HttpMethod.Get,Access(adminMember),super)).Content.ReadFromJsonAsync<JsonElement>();
        var grants=Strings(again.GetProperty("admin").GetProperty("permissions"));
        Assert.DoesNotContain("menu:manage",grants);
        Assert.Contains("tenant:manage",grants);
        Assert.Single(again.GetProperty("history").EnumerateArray());
        // Their added Setup covers outlets even with the menu off.
        Assert.Equal(HttpStatusCode.OK,(await Send(HttpMethod.Put,"/api/tenants/current/outlets/"+outlet,admin,outletBody)).StatusCode);

        // In another role the added feature goes, the block stays, and the Super Admin can still find them.
        await Sql("UPDATE public.tenant_members SET role='viewer' WHERE id=@id",("id",adminMember));
        var list=await (await Send(HttpMethod.Get,"/api/admin/restaurants/admins",super)).Content.ReadFromJsonAsync<JsonElement>();
        var listed=Assert.Single(list.EnumerateArray(),a=>a.GetProperty("membershipId").GetGuid()==adminMember);
        Assert.DoesNotContain("tenant:manage",Strings(listed.GetProperty("permissions")));

        // Switching everything back restores the owner and leaves nothing behind.
        await Set(ownerMember,new(){["inventory:read"]=true,["inventory:manage"]=true,["tenant:manage"]=true,["roles:manage"]=true});
        Assert.Equal(HttpStatusCode.OK,await Get("inventory/items",owner));
        Assert.Equal(0L,await Sql("SELECT count(*) FROM hospitality_private.admin_access WHERE user_id=@owner",("owner",owner)));
    }
}
