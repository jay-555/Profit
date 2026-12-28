using System.ComponentModel.DataAnnotations;
using HospitalityOS.Api.Authorization;
using HospitalityOS.Api.Controllers;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Services;
using HospitalityOS.Domain.Authorization;
using Microsoft.AspNetCore.Mvc;
using Xunit;

namespace HospitalityOS.Application.Tests;

public class StaffPinTests
{
    [Theory]
    [InlineData("012345",true)]
    [InlineData("12345",false)]
    [InlineData("1234567",false)]
    [InlineData("12345 ",false)]
    [InlineData("12345a",false)]
    [InlineData("",false)]
    [InlineData("0123",true)]
    [InlineData("123",false)]
    public void Pin_is_four_or_six_digits_and_email_is_optional(string pin,bool expected)
    {
        var create=new StaffPinController.Provision {Pin=pin};
        var login=new StaffPinController.Login {EmployeeId="EMP0000ABCDEF",Pin=pin,Device="test"};
        foreach(var model in new object[]{create,login})
            Assert.Equal(expected,Validator.TryValidateObject(model,new ValidationContext(model),null,true));
    }

    [Theory]
    [InlineData("111111",true)]
    [InlineData("000000",true)]
    [InlineData("121212",true)]
    [InlineData("123123",true)]
    [InlineData("123456",true)]
    [InlineData("012345",true)]
    [InlineData("654321",true)]
    [InlineData("890123",true)]
    [InlineData("112233",true)]
    [InlineData("665544",true)]
    [InlineData("246810",false)]
    [InlineData("135791",false)]
    [InlineData("054321",false)]
    [InlineData("112244",false)]
    [InlineData("482915",false)]
    [InlineData("1111",true)]
    [InlineData("1212",true)]
    [InlineData("1234",true)]
    [InlineData("8901",true)]
    [InlineData("4321",true)]
    [InlineData("1122",true)]
    [InlineData("1221",false)]
    [InlineData("4829",false)]
    public void Easy_pins_are_recognised(string pin,bool easy)=>Assert.Equal(easy,PinPolicy.IsEasy(pin));

    [Theory]
    [InlineData("waiter","W01,W03","W04")]
    [InlineData("cashier","W01","C01")]
    [InlineData("kitchen_staff","","K01")]
    [InlineData("waiter","EMP0000ABCDEF,WASEEM","W01")]
    [InlineData("waiter","W99","W100")]
    public void The_next_free_code_follows_the_role(string role,string taken,string expected)=>
        Assert.Equal(expected,StaffPinController.NextCode(role,taken.Split(',',StringSplitOptions.RemoveEmptyEntries)));

    [Theory]
    [InlineData("AB",true)]
    [InlineData("ravi",true)]
    [InlineData("EMP0000ABCDEF",true)]
    [InlineData("A",false)]
    [InlineData("ABCDEFGHIJKLM",false)]
    [InlineData("RA VI",false)]
    [InlineData("98765 43210",true)]
    [InlineData("+91 98765-43210",true)]
    public void Sign_in_accepts_custom_and_older_codes(string code,bool expected)
    {
        var login=new StaffPinController.Login {EmployeeId=code,Pin="482915",Device="test"};
        Assert.Equal(expected,Validator.TryValidateObject(login,new ValidationContext(login),null,true));
    }

    [Fact]
    public async Task Missing_tenant_or_actor_cannot_list_create_or_reset_staff_pins()
    {
        var context=new TenantContext();
        var controller=new StaffPinController(null!,context,new Actor(null),null!,Pins.Hasher());
        Assert.IsType<ForbidResult>(await controller.Directory(default));
        var request=new StaffPinController.Provision { Pin="000123", Name="Asha", Role="waiter" };
        Assert.IsType<ForbidResult>(await controller.Save(request,default));
        request.MemberId=Guid.NewGuid();
        Assert.IsType<ForbidResult>(await controller.Save(request,default));
    }

    [Theory]
    [InlineData("cashier")]
    [InlineData("manager")]
    [InlineData("accountant")]
    public async Task Roles_that_handle_money_or_approvals_need_six_digits(string role)
    {
        var context=new TenantContext();
        context.SetTenant(Guid.NewGuid(),"Demo","demo","admin");
        context.SetEffectivePermissions(RolePermissions.GetPermissionsForRole("admin"));
        var controller=new StaffPinController(null!,context,new Actor(Guid.NewGuid()),null!,Pins.Hasher());
        var result=Assert.IsType<ObjectResult>(await controller.Save(new StaffPinController.Provision { Pin="0123", Name="Asha", Role=role },default));
        Assert.Equal(400,result.StatusCode);
        Assert.Contains("6-digit",Assert.IsType<ProblemDetails>(result.Value).Detail);
    }

    [Fact]
    public async Task A_manager_needs_a_temporary_pin_as_well_as_the_setup_code()
    {
        var context=new TenantContext();
        context.SetTenant(Guid.NewGuid(),"Demo","demo","admin");
        context.SetEffectivePermissions(RolePermissions.GetPermissionsForRole("admin"));
        var controller=new StaffPinController(null!,context,new Actor(Guid.NewGuid()),null!,Pins.Hasher());
        var result=Assert.IsType<ObjectResult>(await controller.Save(new StaffPinController.Provision { Name="Asha", Role="manager" },default));
        Assert.Equal(400,result.StatusCode);
        Assert.Contains("temporary PIN",Assert.IsType<ProblemDetails>(result.Value).Detail);
        Assert.Equal(["manager"],StaffPinController.StaffRoles.Where(PinPolicy.NeedsTemporaryFor));
    }

    [Fact]
    public void No_pin_matches_an_account_that_has_none()
    {
        foreach(var guess in new[]{"","0000","482915"})Assert.False(Pins.Hasher().Verify(PinPolicy.NotChosen,guess).Right);
    }

    [Fact]
    public async Task Create_rejects_missing_name_and_disallowed_role()
    {
        var context=new TenantContext();
        context.SetTenant(Guid.NewGuid(),"Demo","demo","admin");
        context.SetEffectivePermissions(RolePermissions.GetPermissionsForRole("admin"));
        var controller=new StaffPinController(null!,context,new Actor(Guid.NewGuid()),null!,Pins.Hasher());
        var missingName=Assert.IsType<ObjectResult>(await controller.Save(new StaffPinController.Provision { Pin="000123", Role="waiter" },default));
        Assert.Equal(400,missingName.StatusCode);
        var ownerRole=Assert.IsType<ObjectResult>(await controller.Save(new StaffPinController.Provision { Pin="000123", Name="Asha", Role="owner" },default));
        Assert.Equal(400,ownerRole.StatusCode);
        var adminRole=Assert.IsType<ObjectResult>(await controller.Save(new StaffPinController.Provision { Pin="000123", Name="Asha", Role="admin" },default));
        Assert.Equal(400,adminRole.StatusCode);
    }

    [Theory]
    [InlineData("owner","accountant,cashier,kitchen_staff,manager,waiter")]
    [InlineData("admin","accountant,cashier,kitchen_staff,manager,waiter")]
    [InlineData("manager","cashier,kitchen_staff,waiter")]
    [InlineData("waiter","")]
    [InlineData("cashier","")]
    [InlineData("kitchen_staff","")]
    [InlineData("accountant","")]
    public void Assignable_roles_follow_the_callers_grants(string role,string expected)
    {
        var roles=StaffPinController.AssignableRoles(RolePermissions.GetPermissionsForRole(role)).Order();
        Assert.Equal(expected,string.Join(",",roles));
    }

    [Fact]
    public void Staff_register_alone_never_allows_manager_accountant_owner_or_admin()
    {
        var roles=StaffPinController.AssignableRoles(["tenant:read","staff:register"]);
        foreach(var role in new[]{"manager","accountant","owner","admin"})Assert.DoesNotContain(role,roles);
    }

    [Theory]
    [InlineData("manager")]
    [InlineData("accountant")]
    public async Task Manager_cannot_register_a_manager_or_accountant(string role)
    {
        var controller=Manager();
        var result=Assert.IsType<ObjectResult>(await controller.Save(new StaffPinController.Provision { Pin="000123", Name="Asha", Role=role },default));
        Assert.Equal(403,result.StatusCode);
    }

    [Theory]
    [InlineData("owner")]
    [InlineData("admin")]
    public async Task Manager_gets_a_validation_error_for_roles_outside_the_staff_list(string role)
    {
        var result=Assert.IsType<ObjectResult>(await Manager().Save(new StaffPinController.Provision { Pin="000123", Name="Asha", Role=role },default));
        Assert.Equal(400,result.StatusCode);
    }

    [Fact]
    public async Task Manager_cannot_skip_the_name()
    {
        var controller=Manager();
        var blank=Assert.IsType<ObjectResult>(await controller.Save(new StaffPinController.Provision { Pin="000123", Name=" ", Role="waiter" },default));
        Assert.Equal(400,blank.StatusCode);
    }

    [Theory]
    [InlineData("waiter")]
    [InlineData("cashier")]
    [InlineData("kitchen_staff")]
    [InlineData("accountant")]
    public async Task Frontline_roles_cannot_register_staff_or_read_role_choices(string role)
    {
        var context=new TenantContext();
        context.SetTenant(Guid.NewGuid(),"Demo","demo",role);
        context.SetEffectivePermissions(RolePermissions.GetPermissionsForRole(role));
        var controller=new StaffPinController(null!,context,new Actor(Guid.NewGuid()),null!,Pins.Hasher());
        Assert.IsType<ForbidResult>(await controller.Save(new StaffPinController.Provision { Pin="000123", Name="Asha", Role="waiter" },default));
        Assert.IsType<ForbidResult>(await controller.Roles(default));
    }

    private static StaffPinController Manager()
    {
        var context=new TenantContext();
        context.SetTenant(Guid.NewGuid(),"Demo","demo","manager");
        context.SetEffectivePermissions(RolePermissions.GetPermissionsForRole("manager"));
        return new StaffPinController(null!,context,new Actor(Guid.NewGuid()),null!,Pins.Hasher());
    }

    private sealed class Actor(Guid? id):ICurrentUserService
    {
        public bool IsAuthenticated=>id.HasValue;
        public Guid? UserId=>id;
        public string? Email=>null;
        public string? Role=>null;
    }
}
public class StaffDeviceLabelTests
{
    [Xunit.Theory]
    [Xunit.InlineData("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36","Chrome on Android")]
    [Xunit.InlineData("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1 Version/18.0 Mobile Safari/604.1","Safari on iPhone")]
    [Xunit.InlineData("Mozilla/5.0 (Windows NT 10.0) Chrome/130.0 Safari/537.36 Edg/130.0","Edge on Windows")]
    [Xunit.InlineData(null,"Browser")]
    public void Devices_get_a_readable_name(string? agent,string expected)=>
        Xunit.Assert.Equal(expected,HospitalityOS.Api.Controllers.StaffPinController.DeviceLabel(agent));
}
