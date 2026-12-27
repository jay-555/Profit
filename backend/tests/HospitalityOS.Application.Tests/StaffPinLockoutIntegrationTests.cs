using HospitalityOS.Api.Authorization;
using HospitalityOS.Api.Controllers;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

namespace HospitalityOS.Application.Tests;

public sealed class StaffPinLockoutIntegrationTests
{
    [InventoryIntegrationFact]
    public async Task Only_the_paired_browser_can_lock_a_person_out_and_easy_pins_are_refused()
    {
        var connection=Environment.GetEnvironmentVariable("HOS_LIVE_TEST_CONNECTION")??throw new InvalidOperationException("Disposable connection required.");
        await using var factory=new NpgsqlDbConnectionFactory(new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?>{
            ["ConnectionStrings:DefaultConnection"]=AppLogin.For(connection)
        }).Build());
        var controller=new StaffPinController(factory,null!,null!,null!);
        await using var db=new NpgsqlConnection(connection);await db.OpenAsync();
        async Task<object?> Sql(string sql,params (string,object)[] args)
        {
            await using var cmd=new NpgsqlCommand(sql,db);
            foreach(var (key,value) in args)cmd.Parameters.AddWithValue(key,value);
            return await cmd.ExecuteScalarAsync();
        }
        Assert.Equal("YES",await Sql("SELECT current_setting('hospitalityos.disposable',true)"));
        var tenant=Guid.NewGuid();var user=Guid.NewGuid();var outlet=Guid.NewGuid();
        var employee="EMP"+Guid.NewGuid().ToString("N")[..10].ToUpperInvariant();
        await Sql("""
            INSERT INTO auth.users(id,email) VALUES(@user,@email);
            INSERT INTO public.tenants(id,name,slug) VALUES(@tenant,'Lockout Test',@slug);
            INSERT INTO public.outlets(id,tenant_id,name) VALUES(@outlet,@tenant,'Main');
            WITH member AS (INSERT INTO public.tenant_members(tenant_id,user_id,role) VALUES(@tenant,@user,'waiter') RETURNING id),
            assigned AS (INSERT INTO public.staff_outlet_assignments(tenant_id,member_id,outlet_id) SELECT @tenant,id,@outlet FROM member RETURNING member_id)
            INSERT INTO hospitality_private.staff_pin(member_id,tenant_id,employee_id,pin_hash,pairing_hash,changed_by)
            SELECT member_id,@tenant,@employee,@pin,@pairing,@user FROM assigned;
            """,("user",user),("email",user.ToString("N")+"@example.invalid"),("tenant",tenant),("slug","pin-"+tenant.ToString("N")),
            ("outlet",outlet),("employee",employee),("pin",new PasswordHasher<string>().HashPassword("","739201")),
            ("pairing",StaffPinHandler.Digest("setup-code")));

        async Task<IActionResult> SignIn(string pin,string device,string? newPin=null)=>await controller.SignIn(
            new StaffPinController.Login {EmployeeId=employee,Pin=pin,Device=device,NewPin=newPin},default);
        async Task<object?> Locked()=>await Sql("SELECT locked_until IS NOT NULL FROM hospitality_private.staff_pin WHERE employee_id=@id",("id",employee));

        var easy=Assert.IsType<ObjectResult>(await SignIn("739201","setup-code","123456"));
        Assert.Equal(400,easy.StatusCode);
        Assert.Contains("too easy",Assert.IsType<ProblemDetails>(easy.Value).Detail);
        var first=Assert.IsType<OkObjectResult>(await SignIn("739201","setup-code","482915"));
        var device=(string)first.Value!.GetType().GetProperty("device")!.GetValue(first.Value)!;

        for(var i=0;i<8;i++)Assert.IsType<ObjectResult>(await SignIn("000000","someone-elses-browser"));
        Assert.Equal(false,await Locked());
        Assert.IsType<OkObjectResult>(await SignIn("482915",device));

        for(var i=0;i<5;i++)Assert.IsType<ObjectResult>(await SignIn("000000",device));
        Assert.Equal(true,await Locked());
        Assert.IsType<ObjectResult>(await SignIn("482915",device));
    }
}
