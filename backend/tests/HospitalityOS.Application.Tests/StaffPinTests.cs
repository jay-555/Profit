using System.ComponentModel.DataAnnotations;
using HospitalityOS.Api.Controllers;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Services;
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
    public void Pin_is_exactly_six_digits_and_email_is_optional(string pin,bool expected)
    {
        var create=new StaffPinController.Provision {Pin=pin};
        var login=new StaffPinController.Login {EmployeeId="EMP0000ABCDEF",Pin=pin,Device="test"};
        foreach(var model in new object[]{create,login})
            Assert.Equal(expected,Validator.TryValidateObject(model,new ValidationContext(model),null,true));
    }

    [Fact]
    public async Task Missing_tenant_or_actor_cannot_list_create_or_reset_staff_pins()
    {
        var context=new TenantContext();
        var controller=new StaffPinController(null!,context,new Actor(null),null!);
        Assert.IsType<ForbidResult>(await controller.Directory(default));
        var request=new StaffPinController.Provision { Pin="000123", Name="Asha", Role="waiter" };
        Assert.IsType<ForbidResult>(await controller.Save(request,default));
        request.MemberId=Guid.NewGuid();
        Assert.IsType<ForbidResult>(await controller.Save(request,default));
    }

    [Fact]
    public async Task Create_rejects_missing_name_and_disallowed_role()
    {
        var context=new TenantContext();
        context.SetTenant(Guid.NewGuid(),"Demo","demo","admin");
        var controller=new StaffPinController(null!,context,new Actor(Guid.NewGuid()),null!);
        var missingName=Assert.IsType<ObjectResult>(await controller.Save(new StaffPinController.Provision { Pin="000123", Role="waiter" },default));
        Assert.Equal(400,missingName.StatusCode);
        var ownerRole=Assert.IsType<ObjectResult>(await controller.Save(new StaffPinController.Provision { Pin="000123", Name="Asha", Role="owner" },default));
        Assert.Equal(400,ownerRole.StatusCode);
        var adminRole=Assert.IsType<ObjectResult>(await controller.Save(new StaffPinController.Provision { Pin="000123", Name="Asha", Role="admin" },default));
        Assert.Equal(400,adminRole.StatusCode);
    }

    private sealed class Actor(Guid? id):ICurrentUserService
    {
        public bool IsAuthenticated=>id.HasValue;
        public Guid? UserId=>id;
        public string? Email=>null;
        public string? Role=>null;
    }
}
