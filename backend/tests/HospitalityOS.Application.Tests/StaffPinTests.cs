using System.ComponentModel.DataAnnotations;
using HospitalityOS.Api.Controllers;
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

    [Theory]
    [InlineData("manager")]
    [InlineData("admin")]
    [InlineData("waiter")]
    [InlineData("cashier")]
    public async Task Nonowners_cannot_list_create_or_reset_staff_pins(string role)
    {
        var context=new TenantContext();
        context.SetTenant(Guid.NewGuid(),"Demo","demo",role);
        var controller=new StaffPinController(null!,context,null!,null!);
        Assert.IsType<ForbidResult>(await controller.Directory(default));
        var request=new StaffPinController.Provision { Pin="000123", Role="waiter" };
        Assert.IsType<ForbidResult>(await controller.Save(request,default));
        request.MemberId=Guid.NewGuid();
        Assert.IsType<ForbidResult>(await controller.Save(request,default));
    }
}
