using HospitalityOS.Api.Authorization;
using HospitalityOS.Api.Controllers;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Services;
using HospitalityOS.Domain.Authorization;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

namespace HospitalityOS.Application.Tests;

public sealed class StaffPinSelfServiceIntegrationTests
{
    [InventoryIntegrationFact]
    public async Task Managers_reset_only_their_own_frontline_staff_and_people_change_their_own_pin()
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

        var tenant=Guid.NewGuid();var mine=Guid.NewGuid();var theirs=Guid.NewGuid();
        await Sql("""
            INSERT INTO public.tenants(id,name,slug) VALUES(@tenant,'Reset Test',@slug);
            INSERT INTO public.outlets(id,tenant_id,name) VALUES(@mine,@tenant,'Main'),(@theirs,@tenant,'Terrace');
            """,("tenant",tenant),("slug","reset-"+tenant.ToString("N")),("mine",mine),("theirs",theirs));
        async Task<(Guid Member,Guid User)> Staff(string code,string role,params Guid[] outlets)
        {
            var user=Guid.NewGuid();
            var member=(Guid)(await Sql("""
                INSERT INTO auth.users(id,email) VALUES(@user,@email);
                WITH member AS (INSERT INTO public.tenant_members(tenant_id,user_id,role) VALUES(@tenant,@user,@role) RETURNING id),
                assigned AS (INSERT INTO public.staff_outlet_assignments(tenant_id,member_id,outlet_id)
                    SELECT @tenant,id,unnest(@outlets) FROM member)
                INSERT INTO hospitality_private.staff_pin(member_id,tenant_id,employee_id,pin_hash,pairing_hash,temporary,changed_by)
                SELECT id,@tenant,@code,@pin,@pairing,false,@user FROM member RETURNING member_id
                """,("user",user),("email",user.ToString("N")+"@example.invalid"),("tenant",tenant),("role",role),("outlets",outlets),
                ("code",code),("pin",new PasswordHasher<string>().HashPassword("","739201")),("pairing",StaffPinHandler.Digest(user.ToString("N")))))!;
            return (member,user);
        }
        var manager=await Staff("M01","manager",mine);
        var waiter=await Staff("W01","waiter",mine);
        var cashier=await Staff("C01","cashier",mine);
        var elsewhere=await Staff("W02","waiter",theirs);
        var both=await Staff("W03","waiter",mine,theirs);
        var colleague=await Staff("M02","manager",mine);
        var promoted=await Staff("W04","waiter",mine);
        await Sql("""
            UPDATE public.staff_outlet_assignments SET role_id=(SELECT id FROM public.tenant_roles WHERE tenant_id=@t AND role_key='manager')
            WHERE member_id=@member
            """,("t",tenant),("member",promoted.Member));

        var context=new TenantContext();
        context.SetTenant(tenant,"Reset Test","reset","manager");
        context.SetEffectivePermissions(RolePermissions.GetPermissionsForRole("manager"));
        var controller=new StaffPinController(factory,context,new Actor(manager.User),null!,Pins.Hasher());

        var listed=Assert.IsType<List<object>>(Assert.IsType<OkObjectResult>(await controller.Directory(default)).Value)
            .Select(row=>(string)row.GetType().GetProperty("employeeId")!.GetValue(row)!).Order();
        Assert.Equal(["C01","W01"],listed);

        Task<IActionResult> Reset(Guid member)=>controller.Save(new StaffPinController.Provision {MemberId=member,Pin="482915"},default);
        foreach(var allowed in new[]{waiter.Member,cashier.Member})Assert.IsType<OkObjectResult>(await Reset(allowed));
        foreach(var refused in new[]{elsewhere.Member,both.Member,colleague.Member,promoted.Member,manager.Member})
            Assert.Equal(409,Assert.IsType<ObjectResult>(await Reset(refused)).StatusCode);

        // Unlocking follows the same rule as resetting, and leaves the PIN alone.
        await Sql("UPDATE hospitality_private.staff_pin SET failures=10,locked_until='infinity',approval_locked_until=now()+interval '1 hour' WHERE tenant_id=@t",("t",tenant));
        Assert.IsType<NoContentResult>(await controller.Unlock(waiter.Member,default));
        Assert.Equal(true,await Sql("SELECT locked_until IS NULL AND failures=0 AND approval_locked_until IS NULL FROM hospitality_private.staff_pin WHERE member_id=@m",("m",waiter.Member)));
        foreach(var refused in new[]{elsewhere.Member,colleague.Member,promoted.Member,manager.Member})
            Assert.Equal(409,Assert.IsType<ObjectResult>(await controller.Unlock(refused,default)).StatusCode);
        var row=Assert.IsType<List<object>>(Assert.IsType<OkObjectResult>(await controller.Directory(default)).Value)
            .Single(x=>(string)x.GetType().GetProperty("employeeId")!.GetValue(x)! == "C01");
        Assert.Equal(-1,row.GetType().GetProperty("lockedMinutes")!.GetValue(row));
        await Sql("UPDATE hospitality_private.staff_pin SET failures=0,locked_until=NULL WHERE tenant_id=@t",("t",tenant));
        // A cashier's temporary PIN can't be short; a waiter's can.
        async Task<IActionResult> Short(Guid member)=>await controller.Save(new StaffPinController.Provision {MemberId=member,Pin="4829"},default);
        Assert.Equal(400,Assert.IsType<ObjectResult>(await Short(cashier.Member)).StatusCode);
        Assert.IsType<OkObjectResult>(await Short(waiter.Member));

        // Change my PIN: the current PIN is required, easy PINs are refused and the session survives.
        var token="pin_"+StaffPinHandler.Secret();
        await Sql("INSERT INTO hospitality_private.staff_device(member_id,device_hash,session_hash,expires_at) VALUES(@member,@hash,@hash,now()+interval '1 hour')",
            ("hash",StaffPinHandler.Digest(token)),("member",elsewhere.Member));
        var self=new StaffPinController(factory,null!,null!,null!,Pins.Hasher()) {ControllerContext=new ControllerContext {HttpContext=new DefaultHttpContext()}};
        self.Request.Headers.Authorization="Bearer "+token;
        async Task<IActionResult> Change(string current,string next)=>
            await self.ChangeMyPin(new StaffPinController.PinChange {CurrentPin=current,NewPin=next},default);
        string Detail(IActionResult result)=>Assert.IsType<ProblemDetails>(Assert.IsType<ObjectResult>(result).Value).Detail!;

        Assert.Contains("current PIN",Detail(await Change("000000","582931")));
        Assert.Contains("too easy",Detail(await Change("739201","111111")));
        Assert.Equal(4,Assert.IsType<OkObjectResult>(await self.MyPin(default)).Value!.GetType().GetProperty("digits")!
            .GetValue(((OkObjectResult)await self.MyPin(default)).Value));
        // Changing the PIN keeps this sign-in and ends the one on the other device.
        var other=StaffPinHandler.Digest("pin_other"+token);
        await Sql("INSERT INTO hospitality_private.staff_device(member_id,device_hash,session_hash,expires_at) VALUES(@member,@hash,@hash,now()+interval '1 hour')",
            ("hash",other),("member",elsewhere.Member));
        Assert.IsType<NoContentResult>(await Change("739201","582931"));
        Assert.Equal(1L,await Sql("SELECT count(*) FROM hospitality_private.staff_device WHERE member_id=@m AND session_hash IS NOT NULL",("m",elsewhere.Member)));
        Assert.IsType<NoContentResult>(await Change("582931","739201"));
        for(var i=0;i<4;i++)Assert.Contains("current PIN",Detail(await Change("000000","582931")));
        Assert.Contains("15 minutes",Detail(await Change("000000","582931")));
        Assert.Contains("Too many",Detail(await Change("739201","582931")));
    }

    private sealed class Actor(Guid id):ICurrentUserService
    {
        public bool IsAuthenticated=>true;
        public Guid? UserId=>id;
        public string? Email=>null;
        public string? Role=>null;
    }
}
