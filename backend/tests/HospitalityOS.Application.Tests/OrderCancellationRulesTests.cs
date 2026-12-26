using HospitalityOS.Application.Abstractions.Tenancy;
using Xunit;
namespace HospitalityOS.Application.Tests;
public sealed class OrderCancellationRulesTests
{
    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("bad\u0000reason")]
    [InlineData("bad\nreason")]
    public void InvalidReasonsRejected(string? reason)
        => Assert.False(OrderCancellationRules.TryNormalize(reason,out _));
    [Fact]
    public void TrimsAndPreservesMeaning()
    {
        Assert.True(OrderCancellationRules.TryNormalize("  Duplicate order  ",out var normalized));
        Assert.Equal("Duplicate order",normalized);
        Assert.True(OrderCancellationRules.TryNormalize(new string('a',500),out _));
        Assert.False(OrderCancellationRules.TryNormalize(new string('a',501),out _));
    }
}
