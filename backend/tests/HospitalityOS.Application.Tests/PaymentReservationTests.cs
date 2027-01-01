using System.Security.Cryptography;
using System.Text;
using HospitalityOS.Api.Controllers;
using HospitalityOS.Application.Billing;
using Xunit;

public sealed class PaymentReservationTests
{
    [Fact]
    public void OnlineHoldAllowsOnlyUnreservedCashAndTerminalSplits()
    {
        Assert.True(PaymentReservation.Fits(120000,50000,40000));
        Assert.True(PaymentReservation.Fits(80000,50000,30000));
        Assert.False(PaymentReservation.Fits(80000,50000,30001));
        Assert.False(PaymentReservation.Fits(50000,50000,1));
        Assert.True(PaymentReservation.Fits(50000,0,50000));
    }

    [Theory]
    [InlineData(-1,1)]
    [InlineData(0,0)]
    [InlineData(101,1)]
    [InlineData(1,long.MaxValue)]
    public void RejectsInvalidHoldsAndAmounts(long held,long amount) =>
        Assert.False(PaymentReservation.Fits(100,held,amount));

    [Fact]
    public void VerifiedBankTransferRequiresExplicitVerificationAndCannotCarryCash()
    {
        var policy=new PaymentPreferences(true,true,true,true);
        Assert.Throws<ArgumentException>(()=>PaymentCalculator.Calculate(500,0,PaymentMethod.BankTransfer,250,null,policy));
        var verified=policy with {Verified=true};
        Assert.Equal(250,PaymentCalculator.Calculate(500,0,PaymentMethod.BankTransfer,250,null,verified).RemainingMinor);
        Assert.Throws<ArgumentException>(()=>PaymentCalculator.Calculate(500,0,PaymentMethod.BankTransfer,250,250,verified));
    }

    [Fact]
    public void OutletMustHaveAUsableMethod()
    {
        var policy=new OutletPaymentPolicy(0,false,false,false,false,false,false,false,"","");
        Assert.False(policy.Valid);
        Assert.False((policy with { Upi=true }).Valid);
        Assert.True((policy with { Upi=true,Payee="front desk" }).Valid);
        Assert.False((policy with { CreditCard=true }).Valid);
        Assert.False(policy.Allows("gateway"));
        Assert.False(policy.Allows("unknown"));
    }

    [Fact]
    public void ShiftExcludesCreditAndAccountsForCashTipsAndExecutedRefunds()
    {
        var shift=ShiftCloseCalculator.Calculate([("cash",80000L),("due",40000L)],75000,[],0,[],true,10000,10000,5000);
        Assert.Equal(70000,shift.TenderTotalMinor);
        Assert.Equal(75000,shift.CashExpectedMinor);
        Assert.Equal(0,shift.CashVarianceMinor);
        Assert.Equal(40000,shift.CreditMinor);
    }

    [Fact]
    public void SignatureBindsExactBytes()
    {
        const string secret="synthetic-test-fixture";
        var body=Encoding.UTF8.GetBytes("{ \"amount\": 500 }");
        var mac=Convert.ToHexString(HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret),body));
        Assert.True(RazorpayClient.Signed(body,mac,secret));
        Assert.False(RazorpayClient.Signed(body,mac,"different"));
        Assert.False(RazorpayClient.Signed(body,new string('x',64),secret));
        Assert.False(RazorpayClient.Signed(body[1..],mac,secret));
    }
}
