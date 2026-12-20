using HospitalityOS.Application.Abstractions.Tenancy;
using Xunit;

namespace HospitalityOS.Application.Tests;

public sealed class DiningCustomerRulesTests
{
    [Theory]
    [InlineData("90000 00001")]
    [InlineData("91 90000 00001")]
    [InlineData("+91 (90000) 00001")]
    public void IndianFormatsHaveTheSameLookupKey(string value)
    {
        Assert.Equal("+919000000001", DiningCustomerRules.NormalizePhone(value));
    }

    [Theory]
    [InlineData("90000A0001")]
    [InlineData("++919000000001")]
    [InlineData("+0000000000")]
    [InlineData("12345")]
    public void InvalidNumbersAreRejected(string value)
    {
        Assert.Null(DiningCustomerRules.NormalizePhone(value));
    }

    [Fact]
    public void CustomerNameIsOptionalAndControlsAreRejected()
    {
        Assert.Equal(new DiningCustomerInput("+919000000001", null),
            DiningCustomerRules.Normalize(new("9000000001", " ")));
        Assert.Null(DiningCustomerRules.Normalize(new("9000000001", "Name\nInjected")));
    }

    [Theory]
    [InlineData("off", true)]
    [InlineData("optional", true)]
    [InlineData("required_before_bill", true)]
    [InlineData("required", false)]
    [InlineData("Optional", false)]
    [InlineData("", false)]
    [InlineData(null, false)]
    public void CustomerCaptureAcceptsOnlyTheThreeOutletRules(string? mode, bool valid)
        => Assert.Equal(valid, CustomerCapture.IsValid(mode));
}
