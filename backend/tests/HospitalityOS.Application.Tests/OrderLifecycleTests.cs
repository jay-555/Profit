using HospitalityOS.Application.Abstractions.Tenancy;
using Xunit;
namespace HospitalityOS.Application.Tests;
public sealed class OrderLifecycleTests
{
    [Theory]
    [InlineData("draft",true)]
    [InlineData("confirmed",false)]
    [InlineData("cancelled",false)]
    [InlineData("completed",false)]
    [InlineData("unknown",false)]
    public void OnlyDraftCanBeCancelled(string status,bool expected)=>Assert.Equal(expected,OrderLifecycle.CanCancel(status));
    [Theory]
    [InlineData("draft",0,false)]
    [InlineData("draft",1,true)]
    [InlineData("confirmed",1,false)]
    [InlineData("cancelled",1,false)]
    [InlineData("completed",1,false)]
    [InlineData("unknown",1,false)]
    public void OnlyNonemptyDraftCanBeConfirmed(string status,int count,bool expected)
        => Assert.Equal(expected,OrderLifecycle.CanConfirm(status,count));
}
