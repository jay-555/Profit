using HospitalityOS.Application.Employees;
using Xunit;

namespace HospitalityOS.Application.Tests;

public class EmployeeInvitationTests
{
    [Fact]
    public void NormalizationProducesStableFingerprint()
    {
        var a=Guid.NewGuid();var b=Guid.NewGuid();var role=Guid.NewGuid();var op=Guid.NewGuid();
        var x=EmployeeInvitationService.Normalize(new(" Employee "," USER@example.invalid ",null,role,new[]{a,b},op));
        var y=EmployeeInvitationService.Normalize(new("Employee","user@example.invalid",null,role,new[]{b,a},op));
        Assert.Equal("user@example.invalid",x.Email);
        Assert.Equal(x.Fingerprint,y.Fingerprint);
    }
    [Fact]
    public void DuplicateOutletsRejected()
    {
        var outlet=Guid.NewGuid();
        Assert.Throws<EmployeeInvitationException>(()=>EmployeeInvitationService.Normalize(new("Employee","user@example.invalid",null,Guid.NewGuid(),new[]{outlet,outlet},Guid.NewGuid())));
    }
    [Theory]
    [InlineData("invalid")]
    [InlineData("Name <user@example.invalid>")]
    public void InvalidEmailRejected(string email)
        => Assert.Throws<EmployeeInvitationException>(()=>EmployeeInvitationService.Normalize(new(null,email,null,Guid.NewGuid(),Array.Empty<Guid>(),Guid.NewGuid())));
}
