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
    [Theory]
    [InlineData("waiter",false,true,false)]
    [InlineData("waiter",true,false,false)]
    [InlineData("waiter",true,true,true)]
    [InlineData("WAITER",false,false,false)]
    [InlineData("owner",false,false,true)]
    [InlineData("cashier",false,false,true)]
    public void WaiterRequiresExplicitAcknowledgmentAndSubtotal(string role,bool acknowledged,bool hasSubtotal,bool expected)
        => Assert.Equal(expected,WaiterConfirmationRules.Allows(role,acknowledged,hasSubtotal?0m:null));
}
