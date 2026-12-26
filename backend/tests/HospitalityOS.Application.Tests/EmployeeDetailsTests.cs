using HospitalityOS.Application.Employees;
using Xunit;
namespace HospitalityOS.Application.Tests;
public class EmployeeDetailsTests
{
    [Fact] public void NormalizeTrimsAndPreservesVersion()
    {
        var v=DateTime.UtcNow;var result=new UpdateEmployeeDetails("  Employee  "," +919876543210 ",v).Normalize();
        Assert.Equal("Employee",result.FullName);Assert.Equal("+919876543210",result.MobileNumber);Assert.Equal(v,result.ExpectedUpdatedAt);
    }
    [Theory][InlineData("123")][InlineData("+0123456789")]
    public void RejectInvalidPhone(string phone)=>Assert.Throws<EmployeeInvitationException>(()=>new UpdateEmployeeDetails("Employee",phone,null).Normalize());
}
