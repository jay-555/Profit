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

public sealed class EmployeeCodeIntegrationTests
{
    [InventoryIntegrationFact]
    public async Task Codes_are_unique_per_restaurant_changeable_and_approval_tries_count_separately()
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

        async Task<(Guid Tenant,Guid Owner,Guid Outlet)> Restaurant()
        {
            var tenant=Guid.NewGuid();var owner=Guid.NewGuid();var outlet=Guid.NewGuid();
            await Sql("""
                INSERT INTO auth.users(id,email) VALUES(@owner,@email);
                INSERT INTO public.tenants(id,name,slug) VALUES(@tenant,'Code Test',@slug);
                INSERT INTO public.tenant_members(tenant_id,user_id,role) VALUES(@tenant,@owner,'owner');
                INSERT INTO public.outlets(id,tenant_id,name) VALUES(@outlet,@tenant,'Main');
                """,("owner",owner),("email",owner.ToString("N")+"@example.invalid"),("tenant",tenant),
                ("slug","code-"+tenant.ToString("N")),("outlet",outlet));
            return (tenant,owner,outlet);
        }
        async Task<(Guid Member,Guid User)> Staff((Guid Tenant,Guid Owner,Guid Outlet) at,string code,string role,string setup)
        {
            var user=Guid.NewGuid();
            var member=(Guid)(await Sql("""
                INSERT INTO auth.users(id,email) VALUES(@user,@email);
                WITH member AS (INSERT INTO public.tenant_members(tenant_id,user_id,role) VALUES(@tenant,@user,@role) RETURNING id),
                assigned AS (INSERT INTO public.staff_outlet_assignments(tenant_id,member_id,outlet_id) SELECT @tenant,id,@outlet FROM member RETURNING member_id)
                INSERT INTO hospitality_private.staff_pin(member_id,tenant_id,employee_id,pin_hash,pairing_hash,changed_by)
                SELECT member_id,@tenant,@code,@pin,@pairing,@user FROM assigned RETURNING member_id
                """,("user",user),("email",user.ToString("N")+"@example.invalid"),("tenant",at.Tenant),("role",role),("outlet",at.Outlet),
                ("code",code),("pin",new PasswordHasher<string>().HashPassword("","739201")),("pairing",StaffPinHandler.Digest(setup))))!;
            return (member,user);
        }
        StaffPinController Owner((Guid Tenant,Guid Owner,Guid Outlet) at)
        {
            var context=new TenantContext();
            context.SetTenant(at.Tenant,"Code Test","code","owner");
            context.SetEffectivePermissions(RolePermissions.GetPermissionsForRole("owner"));
            return new StaffPinController(factory,context,new Actor(at.Owner),null!,Pins.Hasher());
        }
        var anonymous=new StaffPinController(factory,null!,null!,null!,Pins.Hasher());
        async Task<IActionResult> SignIn(string code,string device,string pin="739201",string? newPin=null,params string[] others)=>
            await anonymous.SignIn(new StaffPinController.Login {EmployeeId=code,Pin=pin,Device=device,NewPin=newPin,OtherDevices=others},default);
        static T Read<T>(IActionResult result,string name)
        {
            var value=Assert.IsType<OkObjectResult>(result).Value!;
            return (T)value.GetType().GetProperty(name)!.GetValue(value)!;
        }

        var one=await Restaurant();var two=await Restaurant();
        var setupOne=Guid.NewGuid().ToString("N");var setupTwo=Guid.NewGuid().ToString("N");
        var first=await Staff(one,"RAVI","manager",setupOne);
        var second=await Staff(two,"RAVI","manager",setupTwo);

        // One code, two restaurants: each browser reaches only its own person, in capitals or not.
        var signedInOne=await SignIn("ravi",setupOne,newPin:"482915");
        var signedInTwo=await SignIn("RAVI",setupTwo,newPin:"482915");
        Assert.Equal(first.User,Read<Guid>(signedInOne,"userId"));
        Assert.Equal(second.User,Read<Guid>(signedInTwo,"userId"));
        var deviceOne=Read<string>(signedInOne,"device");
        var deviceTwo=Read<string>(signedInTwo,"device");

        // A second waiter cannot take a code already used in the same restaurant.
        var other=await Staff(one,"W01","waiter",Guid.NewGuid().ToString("N"));
        var owner=Owner(one);
        var taken=Assert.IsType<ObjectResult>(await owner.ChangeCode(other.Member,new StaffPinController.CodeChange {EmployeeCode="ravi"},default));
        Assert.Equal(409,taken.StatusCode);
        Assert.Contains("RAVI",Assert.IsType<ProblemDetails>(taken.Value).Detail);
        Assert.Equal("W02",Read<string>(await owner.SuggestCode("waiter",default),"employeeCode"));

        // A new code keeps the PIN and the paired browser, even when the browser still lists another person first.
        Assert.IsType<OkObjectResult>(await owner.ChangeCode(first.Member,new StaffPinController.CodeChange {EmployeeCode="boss1"},default));
        Assert.Equal(first.User,Read<Guid>(await SignIn("BOSS1",deviceTwo,"482915",null,deviceOne),"userId"));
        Assert.Equal("RAVI",await Sql("""
            SELECT details->>'from' FROM public.tenant_role_audit WHERE tenant_id=@t AND action='member.code_changed'
            """,("t",one.Tenant)));
        // Another restaurant's owner cannot rename this person.
        var outsider=Assert.IsType<ObjectResult>(await Owner(two).ChangeCode(first.Member,new StaffPinController.CodeChange {EmployeeCode="X99"},default));
        Assert.Equal(409,outsider.StatusCode);

        // A mobile number works in place of the code, however it is typed, and one number can be used in two restaurants.
        async Task<IActionResult> Number((Guid Tenant,Guid Owner,Guid Outlet) at,Guid member,string? mobile)=>
            await Owner(at).ChangeMobile(member,new StaffPinController.MobileChange {Mobile=mobile},default);
        Assert.Equal("+919876543210",Read<string>(await Number(one,first.Member,"98765 43210"),"mobile"));
        Assert.IsType<OkObjectResult>(await Number(two,second.Member,"+91 98765-43210"));
        foreach(var typed in new[]{"9876543210","98765 43210","+919876543210"})
        {
            var signedIn=await SignIn(typed,deviceTwo,"482915",null,deviceOne);
            Assert.Contains(Read<Guid>(signedIn,"userId"),new[]{first.User,second.User});
            Assert.Equal(first.User,Read<Guid>(await SignIn(typed,deviceOne,"482915"),"userId"));
        }
        Assert.Equal("BOSS1",Read<string>(await SignIn("9876543210",deviceOne,"482915"),"employeeId"));
        Assert.Equal(400,Assert.IsType<ObjectResult>(await SignIn("9876543210","someone-elses-browser","482915")).StatusCode);
        Assert.Equal(409,Assert.IsType<ObjectResult>(await Number(one,other.Member,"9876543210")).StatusCode);
        Assert.Equal(400,Assert.IsType<ObjectResult>(await Number(one,other.Member,"12345")).StatusCode);
        Assert.Equal(409,Assert.IsType<ObjectResult>(await Number(two,other.Member,"9876500000")).StatusCode);
        Assert.Equal(400,Assert.IsType<ObjectResult>(await owner.ChangeCode(other.Member,
            new StaffPinController.CodeChange {EmployeeCode="9876500000"},default)).StatusCode);
        Assert.Equal(first.User,await new ApprovalPinVerifier(factory,Pins.Hasher()).VerifyAsync(one.Tenant,"98765 43210","482915",default));
        // The log says the number changed and never holds the number.
        Assert.Equal(true,await Sql("SELECT count(*)=1 AND bool_and(details='{}') FROM public.tenant_role_audit WHERE tenant_id=@t AND action='member.mobile_changed'",("t",one.Tenant)));
        Assert.IsType<OkObjectResult>(await Number(one,first.Member," "));
        Assert.IsType<ObjectResult>(await SignIn("9876543210",deviceOne,"482915"));

        // Wrong approval tries lock approvals only; the manager can still sign in.
        var approvals=new ApprovalPinVerifier(factory,Pins.Hasher());
        Assert.Equal(first.User,await approvals.VerifyAsync(one.Tenant,"boss1","482915",default));
        for(var i=0;i<5;i++)Assert.Null(await approvals.VerifyAsync(one.Tenant,"BOSS1","000000",default));
        Assert.Null(await approvals.VerifyAsync(one.Tenant,"BOSS1","482915",default));
        Assert.IsType<OkObjectResult>(await SignIn("BOSS1",deviceOne,"482915"));
    }

    private sealed class Actor(Guid id):ICurrentUserService
    {
        public bool IsAuthenticated=>true;
        public Guid? UserId=>id;
        public string? Email=>null;
        public string? Role=>null;
    }
}
