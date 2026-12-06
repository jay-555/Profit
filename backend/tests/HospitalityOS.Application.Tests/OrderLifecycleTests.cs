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
}
