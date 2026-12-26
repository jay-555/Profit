using HospitalityOS.Application.Billing;
using Xunit;

namespace HospitalityOS.Application.Tests;

public class SessionPaymentTests
{
    private static readonly PaymentPreferences All = new(true,true,true,true);

    [Fact]
    public void CashThenUpiClosesExactBalance()
    {
        var cash = PaymentCalculator.CalculateSession(61950, 0, PaymentMethod.Cash, 20000, 25000, All);
        Assert.Equal(5000, cash.ChangeMinor);
        Assert.Equal(41950, cash.RemainingMinor);
        var upi = PaymentCalculator.CalculateSession(61950, cash.AmountMinor, PaymentMethod.Upi, 41950, null, All);
        Assert.Equal(0, upi.RemainingMinor);
        var legacy = PaymentCalculator.Calculate(61950, 0, PaymentMethod.Cash, 20000, 25000, All);
        Assert.Equal(cash.ChangeMinor, legacy.ChangeMinor);
        Assert.Equal(cash.RemainingMinor, legacy.RemainingMinor);
    }

    [Theory]
    [InlineData(100, 0)]
    [InlineData(100, 61900)]
    [InlineData(-1, 100)]
    [InlineData(61950, 1)]
    public void InvalidAmountsFail(long paid, long amount) =>
        Assert.Throws<ArgumentException>(() => PaymentCalculator.CalculateSession(61950, paid, PaymentMethod.Upi, amount, null, All));

    [Fact]
    public void LedgerRequiresEveryVersionAndRunningBalance()
    {
        var p = new RecordedPayment(Guid.NewGuid(),Guid.NewGuid(),Guid.NewGuid(),PaymentMethod.Upi,
            20000,null,0,41950,1,Guid.NewGuid(),DateTimeOffset.UtcNow);
        var q = p with { Id=Guid.NewGuid(), OperationId=Guid.NewGuid(), AmountMinor=41950, RemainingMinor=0, ResultingBillVersion=2 };
        Assert.True(PaymentCalculator.ValidLedger(61950,"partially_paid",1,[p]));
        Assert.True(PaymentCalculator.ValidLedger(61950,"paid",2,[p,q]));
        Assert.False(PaymentCalculator.ValidLedger(61950,"paid",2,[q,p]));
        Assert.False(PaymentCalculator.ValidLedger(61950,"paid",2,[p with { RemainingMinor=0 },q]));
        Assert.False(PaymentCalculator.ValidLedger(61950,"paid",1,[p]));
    }
}
