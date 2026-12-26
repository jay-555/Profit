using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Reflection;
using System.Security.Claims;
using System.Text;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.DTOs.Tenants;
using HospitalityOS.Domain.Authorization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.IdentityModel.Tokens;
using Xunit;

namespace HospitalityOS.Application.Tests;

public sealed class StaffPinHttpAuthorizationTests
{
    private const string Issuer="https://fixture.invalid/auth/v1";
    private const string Secret="fixture-only-signing-key-never-use-in-production-123456789";
    private static readonly Guid Tenant=Guid.Parse("10000000-0000-0000-0000-000000000001");
    private static readonly Guid Actor=Guid.Parse("20000000-0000-0000-0000-000000000001");

    private sealed class Factory(string role):WebApplicationFactory<Program>
    {
        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            builder.ConfigureTestServices(services=>{
                if(Environment.Version.Major>=10)services.AddSingleton<IStartupFilter,TestResponseStream>();
                services.RemoveAll<ITenantMembershipService>();
                services.AddSingleton(Stub<ITenantMembershipService>((method,args)=>{
                    if(method.Name!="GetMembershipAsync")throw new InvalidOperationException(method.Name);
                    var allowed=(Guid)args![0]! == Actor && (Guid)args[1]! == Tenant;
                    return Task.FromResult<UserTenantDto?>(allowed
                        ? new(Tenant,"Fixture","fixture",role,RolePermissions.GetPermissionsForRole(role))
                        : null);
                }));
            });
            builder.UseEnvironment("Testing");
            var settings=new Dictionary<string,string?>{
                ["Supabase:Url"]="https://fixture.invalid",
                ["Supabase:Audience"]="authenticated",
                ["Supabase:JwtSecret"]=Secret,
                ["Database:AutoMigrate"]="false",
                ["ConnectionStrings:DefaultConnection"]="Host=127.0.0.1;Port=1;Database=fixture;Username=fixture;Password=fixture;Timeout=1"
            };
            foreach(var entry in settings)builder.UseSetting(entry.Key,entry.Value);
            builder.ConfigureAppConfiguration((_,config)=>config.AddInMemoryCollection(settings));
        }
    }

    private sealed class TestResponseStream:IStartupFilter
    {
        public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next)=>app=>{
            app.Use(async (ctx,run)=>{
                var original=ctx.Response.Body;
                await using var buffered=new System.IO.BufferedStream(original,4096);
                ctx.Response.Body=buffered;
                try{await run(ctx);await buffered.FlushAsync();}
                finally{ctx.Response.Body=original;}
            });
            next(app);
        };
    }

    [Theory]
    [InlineData("waiter")]
    [InlineData("cashier")]
    [InlineData("kitchen_staff")]
    public async Task Roles_without_member_management_cannot_list_or_create_pins(string role)
    {
        using var factory=new Factory(role);
        using var client=Client(factory);
        using var list=await client.GetAsync("/api/staff-pin");
        Assert.Equal(HttpStatusCode.Forbidden,list.StatusCode);
        using var roles=await client.GetAsync("/api/staff-pin/roles");
        Assert.Equal(HttpStatusCode.Forbidden,roles.StatusCode);
        using var create=await client.PostAsJsonAsync("/api/staff-pin",new {name="Asha",role="waiter",outletId=Guid.NewGuid(),pin="123456"});
        Assert.Equal(HttpStatusCode.Forbidden,create.StatusCode);
    }

    [Fact]
    public async Task Managers_can_register_and_reset_frontline_staff_but_not_promote()
    {
        using var factory=new Factory("manager");
        using var client=Client(factory);
        // The fixture has no database: passing authorization surfaces as a server error. Which people a manager
        // may list or reset is decided there, and covered by StaffPinSelfServiceIntegrationTests.
        using var list=await client.GetAsync("/api/staff-pin");
        Assert.NotEqual(HttpStatusCode.Forbidden,list.StatusCode);
        using var reset=await client.PostAsJsonAsync("/api/staff-pin",new {memberId=Guid.NewGuid(),pin="123456"});
        Assert.NotEqual(HttpStatusCode.Forbidden,reset.StatusCode);
        using var manager=await client.PostAsJsonAsync("/api/staff-pin",new {name="Asha",role="manager",outletId=Guid.NewGuid(),pin="123456"});
        Assert.Equal(HttpStatusCode.Forbidden,manager.StatusCode);
        using var accountant=await client.PostAsJsonAsync("/api/staff-pin",new {name="Asha",role="accountant",outletId=Guid.NewGuid(),pin="123456"});
        Assert.Equal(HttpStatusCode.Forbidden,accountant.StatusCode);
        foreach(var role in new[]{"waiter","cashier","kitchen_staff"})
        {
            // The fixture has no database, so passing authorization surfaces as a server error, never 403.
            using var create=await client.PostAsJsonAsync("/api/staff-pin",new {name="Asha",role,outletId=Guid.NewGuid(),pin="123456"});
            Assert.NotEqual(HttpStatusCode.Forbidden,create.StatusCode);
        }
        using var roles=await client.GetAsync("/api/staff-pin/roles");
        Assert.NotEqual(HttpStatusCode.Forbidden,roles.StatusCode);
    }

    [Theory]
    [InlineData("owner")]
    [InlineData("admin")]
    public async Task Member_managers_are_not_forbidden_from_listing_or_resetting_pins(string role)
    {
        using var factory=new Factory(role);
        using var client=Client(factory);
        using var list=await client.GetAsync("/api/staff-pin");
        Assert.NotEqual(HttpStatusCode.Forbidden,list.StatusCode);
        using var reset=await client.PostAsJsonAsync("/api/staff-pin",new {memberId=Guid.NewGuid(),pin="12345"});
        Assert.Equal(HttpStatusCode.BadRequest,reset.StatusCode);
    }

    [Theory]
    [InlineData("owner")]
    [InlineData("admin")]
    public async Task Member_managers_are_rejected_before_the_database_for_an_invalid_pin_or_role(string role)
    {
        using var factory=new Factory(role);
        using var client=Client(factory);
        using var pin=await client.PostAsJsonAsync("/api/staff-pin",new {name="Asha",role="waiter",outletId=Guid.NewGuid(),pin="12345"});
        Assert.Equal(HttpStatusCode.BadRequest,pin.StatusCode);
        using var owner=await client.PostAsJsonAsync("/api/staff-pin",new {name="Asha",role="owner",outletId=Guid.NewGuid(),pin="123456"});
        Assert.Equal(HttpStatusCode.BadRequest,owner.StatusCode);
        using var blank=await client.PostAsJsonAsync("/api/staff-pin",new {name=" ",role="waiter",outletId=Guid.NewGuid(),pin="123456"});
        Assert.Equal(HttpStatusCode.BadRequest,blank.StatusCode);
    }

    private static HttpClient Client(Factory factory)
    {
        var client=factory.CreateClient(new WebApplicationFactoryClientOptions{BaseAddress=new Uri("https://localhost"),AllowAutoRedirect=false});
        client.DefaultRequestHeaders.Authorization=new AuthenticationHeaderValue("Bearer",Token());
        client.DefaultRequestHeaders.Add("X-Tenant-Id",Tenant.ToString());
        return client;
    }

    private static string Token()
    {
        var now=DateTime.UtcNow;
        return new JwtSecurityTokenHandler().WriteToken(new JwtSecurityToken(
            Issuer,"authenticated",
            new[]{new Claim("sub",Actor.ToString()),new Claim("role","authenticated")},
            now.AddMinutes(-5),now.AddMinutes(10),
            new SigningCredentials(new SymmetricSecurityKey(Encoding.UTF8.GetBytes(Secret)),SecurityAlgorithms.HmacSha256)));
    }

    private static T Stub<T>(Func<MethodInfo,object?[]?,object?> handler) where T:class
    {
        var instance=DispatchProxy.Create<T,ScopeProxy>();
        ((ScopeProxy)(object)instance).Handler=handler;
        return instance;
    }

    public class ScopeProxy:DispatchProxy
    {
        public Func<MethodInfo,object?[]?,object?> Handler {get;set;}=null!;
        protected override object? Invoke(MethodInfo? targetMethod,object?[]? args)=>Handler(targetMethod!,args);
    }
}
