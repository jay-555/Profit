using HospitalityOS.Application.Billing;
using Xunit;

public sealed class VerifyPaymentTests
{
    [Fact]
    public void AReferenceStillNeedsTheMerchantCheckAndItsFormat()
    {
        Assert.True(new VerifyPayment(" ab-12/3 ", true).Valid(false));
        Assert.False(new VerifyPayment("AB123", false).Valid(false));
        foreach (var bad in new[] { "", "   ", "AB12", "AB 123", new string('A', 65) }) Assert.False(new VerifyPayment(bad, true).Valid(false), bad);
    }

    [Fact]
    public void WithoutAReferenceNoMerchantCheckMayBeClaimed()
    {
        Assert.True(new VerifyPayment(null, false).Valid(false));
        Assert.False(new VerifyPayment(null, true).Valid(false));
    }

    [Fact]
    public void ARejectionStillNeedsItsReason()
    {
        Assert.False(new VerifyPayment(null, false).Valid(true));
        Assert.True(new VerifyPayment("Not received", true).Valid(true));
    }

    [Fact]
    public void OnlyUpiAndCardsMayGoWithoutOne()
    {
        foreach (var method in new[] { "upi", "debit_card", "credit_card" }) Assert.True(VerifyPayment.MayOmitReference(method), method);
        foreach (var method in new[] { "bank_transfer", "gateway", "cash" }) Assert.False(VerifyPayment.MayOmitReference(method), method);
    }
}
