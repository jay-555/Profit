using HospitalityOS.Application.Abstractions.Tenancy;
using Xunit;
namespace HospitalityOS.Application.Tests;
public sealed class KotLifecycleTests
{
    [Theory]
    [InlineData("queued","start","preparing")]
    [InlineData("preparing","ready","ready")]
    [InlineData("ready","serve","served")]
    [InlineData("queued","serve",null)]
    [InlineData("queued","ready",null)]
    [InlineData("preparing","start",null)]
    [InlineData("ready","start",null)]
    [InlineData("served","serve",null)]
    [InlineData("served","start",null)]
    [InlineData("unknown","start",null)]
    public void TransitionRules(string status,string action,string? expected)
        => Assert.Equal(expected,KotLifecycle.Next(status,action));
}
