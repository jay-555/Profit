using HospitalityOS.Api.Authorization;
using HospitalityOS.Api.Controllers;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Services;
using HospitalityOS.Domain.Authorization;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

namespace HospitalityOS.Application.Tests;

public sealed class StaffDeviceIntegrationTests
{
    [InventoryIntegrationFact]
    public async Task A_person_keeps_several_devices_until_one_is_removed_or_the_pin_is_reset()
    {
        var connection=Environment.GetEnvironmentVariable("HOS_LIVE_TEST_CONNECTION")??throw new InvalidOperationException("Disposable connection required.");
        await using var factory=new NpgsqlDbConnectionFactory(new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?>{
            ["ConnectionStrings:DefaultConnection"]=AppLogin.For(connection)
        }).Build());
        await using var db=new NpgsqlConnection(connection);await db.OpenAsync();
        async Task<object?> Sql(string sql,params (string,object)[] args)
        {
            await using var cmd=new NpgsqlCommand(sql,db);
            foreach(var (key,value) in args)cmd.Parameters.AddWithValue(key,value);
            return await cmd.ExecuteScalarAsync();
        }
        Assert.Equal("YES",await Sql("SELECT current_setting('hospitalityos.disposable',true)"));

        var tenant=Guid.NewGuid();var outlet=Guid.NewGuid();var owner=Guid.NewGuid();var user=Guid.NewGuid();
        await Sql("""
            INSERT INTO auth.users(id,email) VALUES(@owner,@oe),(@user,@ue);
            INSERT INTO public.tenants(id,name,slug) VALUES(@tenant,'Device Test',@slug);
            INSERT INTO public.tenant_members(tenant_id,user_id,role) VALUES(@tenant,@owner,'owner');
            INSERT INTO public.outlets(id,tenant_id,name) VALUES(@outlet,@tenant,'Main');
            """,("owner",owner),("oe",owner.ToString("N")+"@example.invalid"),("user",user),("ue",user.ToString("N")+"@example.invalid"),
            ("tenant",tenant),("slug","device-"+tenant.ToString("N")),("outlet",outlet));
        var member=(Guid)(await Sql("""
            WITH member AS (INSERT INTO public.tenant_members(tenant_id,user_id,role) VALUES(@tenant,@user,'waiter') RETURNING id),
            assigned AS (INSERT INTO public.staff_outlet_assignments(tenant_id,member_id,outlet_id) SELECT @tenant,id,@outlet FROM member)
            INSERT INTO hospitality_private.staff_pin(member_id,tenant_id,employee_id,pin_hash,pairing_hash,changed_by)
            SELECT id,@tenant,'W01',@pin,@pairing,@owner FROM member RETURNING member_id
            """,("tenant",tenant),("user",user),("outlet",outlet),("owner",owner),
            ("pin",new PasswordHasher<string>().HashPassword("","739201")),("pairing",StaffPinHandler.Digest("first-code"))))!;

        var context=new TenantContext();
        context.SetTenant(tenant,"Device Test","device","owner");
        context.SetEffectivePermissions(RolePermissions.GetPermissionsForRole("owner"));
        var manage=new StaffPinController(factory,context,new Actor(owner),null!,Pins.Hasher());
        var anonymous=new StaffPinController(factory,null!,null!,null!,Pins.Hasher());
        Task<IActionResult> SignIn(string device,string pin="482915",string? newPin=null)=>
            anonymous.SignIn(new StaffPinController.Login {EmployeeId="W01",Pin=pin,Device=device,NewPin=newPin},default);
        static string Read(IActionResult result,string name)
        {
            var value=Assert.IsType<OkObjectResult>(result).Value!;
            return (string)value.GetType().GetProperty(name)!.GetValue(value)!;
        }
        async Task<long> Count(string where="true")=>(long)(await Sql($"SELECT count(*) FROM hospitality_private.staff_device WHERE member_id=@m AND {where}",("m",member)))!;

        var phone=Read(await SignIn("first-code","739201","482915"),"device");
        // A code for one more device keeps the PIN, and works once.
        var code=Read(await manage.AddDeviceCode(member,default),"setupCode");
        Assert.IsType<ObjectResult>(await SignIn(code,"000000"));
        var tablet=Read(await SignIn(code),"device");
        Assert.IsType<ObjectResult>(await SignIn(code));
        Assert.NotEqual(phone,tablet);
        Assert.Equal(2,await Count("session_hash IS NOT NULL"));
        Assert.Equal(phone,Read(await SignIn(phone),"device"));

        var rows=Assert.IsType<List<object>>(Assert.IsType<OkObjectResult>(await manage.Devices(member,default)).Value);
        Assert.Equal(2,rows.Count);
        var newest=(Guid)rows[0].GetType().GetProperty("id")!.GetValue(rows[0])!;
        Assert.IsType<NoContentResult>(await manage.RemoveDevice(member,newest,default));
        Assert.IsType<ObjectResult>(await SignIn(tablet));
        Assert.IsType<OkObjectResult>(await SignIn(phone));

        Assert.IsType<OkObjectResult>(await manage.Save(new StaffPinController.Provision {MemberId=member,Pin="000123"},default));
        Assert.Equal(0,await Count());
        Assert.IsType<ObjectResult>(await SignIn(phone));
        var waiting=Assert.IsType<ObjectResult>(await manage.AddDeviceCode(member,default));
        Assert.Equal(409,waiting.StatusCode);
    }

    private sealed class Actor(Guid id):ICurrentUserService
    {
        public bool IsAuthenticated=>true;
        public Guid? UserId=>id;
        public string? Email=>null;
        public string? Role=>null;
    }
}
