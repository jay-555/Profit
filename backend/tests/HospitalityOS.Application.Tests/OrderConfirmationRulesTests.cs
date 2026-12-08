using HospitalityOS.Application.Abstractions.Tenancy;
using Xunit;
namespace HospitalityOS.Application.Tests;
public sealed class OrderConfirmationRulesTests
{
    [Theory]
    [InlineData("draft",0,false)]
    [InlineData("draft",1,true)]
    [InlineData("draft",5,true)]
    [InlineData("confirmed",1,false)]
    [InlineData("cancelled",1,false)]
    [InlineData("completed",1,false)]
    [InlineData("unknown",1,false)]
    public void OnlyNonEmptyDraftCanConfirm(string status,int count,bool expected)
        => Assert.Equal(expected,OrderLifecycle.CanConfirm(status,count));
}
