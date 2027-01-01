using HospitalityOS.Application.Abstractions.Tenancy;
using Xunit;
public class LiveDiningRulesTests
{
    [Theory]
    [InlineData("available",LiveTableAction.Open,false,"occupied")]
    [InlineData("occupied",LiveTableAction.Close,true,"available")]
    [InlineData("cleaning",LiveTableAction.Ready,false,"available")]
    [InlineData("occupied",LiveTableAction.Open,true,null)]
    [InlineData("occupied",LiveTableAction.Close,false,null)]
    [InlineData("available",LiveTableAction.Open,true,null)]
    [InlineData("cleaning",LiveTableAction.Ready,true,null)]
    public void Transition(string status,LiveTableAction action,bool active,string? expected) =>
        Assert.Equal(expected,LiveDiningRules.Next(status,action,active));
}
