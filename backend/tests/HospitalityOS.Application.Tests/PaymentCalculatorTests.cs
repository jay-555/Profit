using HospitalityOS.Application.Billing;
using Xunit;

public sealed class PaymentCalculatorTests
{
    private static readonly PaymentPreferences All = new(true,true,true,true);

    [Theory]
    [InlineData(126000,150000,24000)]
    [InlineData(1,1,0)]
    [InlineData(100000000000L,100000000000L,0)]
    public void CashChange(long amount,long tender,long change)
    {
        Assert.Equal(new PaymentAmounts(amount,tender,change,0),
            PaymentCalculator.Calculate(amount,0,PaymentMethod.Cash,amount,tender,All));
    }

    [Theory]
    [InlineData(PaymentMethod.Upi)]
    [InlineData(PaymentMethod.DebitCard)]
    [InlineData(PaymentMethod.CreditCard)]
    public void Noncash(PaymentMethod method)
    {
        Assert.Equal(new PaymentAmounts(100,null,0,0),PaymentCalculator.Calculate(100,0,method,100,null,All));
        Assert.Throws<ArgumentException>(()=>PaymentCalculator.Calculate(100,0,method,100,100,All));
    }

    [Theory]
    [InlineData(0,0,0,0)]
    [InlineData(-1,0,-1,0)]
    [InlineData(100,1,99,100)]
    [InlineData(100,-1,100,100)]
    [InlineData(100,0,99,100)]
    [InlineData(100,0,101,101)]
    [InlineData(100,0,100,99)]
    [InlineData(100,0,100,null)]
    [InlineData(100,0,100,100000000001L)]
    [InlineData(100000000001L,0,100000000001L,100000000001L)]
    public void InvalidAmounts(long total,long paid,long amount,long? tender)
        => Assert.Throws<ArgumentException>(()=>PaymentCalculator.Calculate(total,paid,PaymentMethod.Cash,amount,tender,All));

    [Theory]
    [InlineData(PaymentMethod.Cash)]
    [InlineData(PaymentMethod.Upi)]
    [InlineData(PaymentMethod.DebitCard)]
    [InlineData(PaymentMethod.CreditCard)]
    [InlineData((PaymentMethod)99)]
    public void DisabledOrUnknownMethod(PaymentMethod method)
        => Assert.Throws<ArgumentException>(()=>PaymentCalculator.Calculate(100,0,method,100,method==PaymentMethod.Cash?100L:null,new(false,false,false,false)));
}
