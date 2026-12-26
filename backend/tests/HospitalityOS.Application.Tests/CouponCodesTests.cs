using HospitalityOS.Application.Billing;
using Xunit;

public sealed class CouponCodesTests
{
    [Theory]
    [InlineData("save10", "SAVE10")]
    [InlineData("  DIWALI  ", "DIWALI")]
    public void Normalize_Accepts_Letters_And_Digits(string input, string expected) =>
        Assert.Equal(expected, CouponCodes.Normalize(input));

    [Theory]
    [InlineData("")]
    [InlineData("A")]
    [InlineData("SAVE-10")]
    [InlineData("SAVE 10")]
    public void Normalize_Rejects_Invalid_Codes(string input) =>
        Assert.Null(CouponCodes.Normalize(input));
}
