using HospitalityOS.Application.Billing;
using Xunit;

public sealed class PaymentCalculatorTests
{
    private static readonly PaymentPreferences All = new(true, true, true, true);

    [Theory]
    [InlineData(126000L, 150000L, 24000L)]
    [InlineData(1L, 1L, 0L)]
    [InlineData(100000000000L, 100000000000L, 0L)]
    public void CashChange(long amount, long tender, long change)
    {
        Assert.Equal(new PaymentAmounts(amount, tender, change, 0),
            PaymentCalculator.Calculate(amount, 0, PaymentMethod.Cash, amount, tender, All));
    }

    [Theory]
    [InlineData(PaymentMethod.Upi)]
    [InlineData(PaymentMethod.DebitCard)]
    [InlineData(PaymentMethod.CreditCard)]
    public void Noncash(PaymentMethod method)
    {
        Assert.Equal(new PaymentAmounts(100, null, 0, 0), PaymentCalculator.Calculate(100, 0, method, 100, null, All));
        Assert.Throws<ArgumentException>(() => PaymentCalculator.Calculate(100, 0, method, 100, 100, All));
    }

    [Theory]
    [InlineData(100L, 0L, PaymentMethod.Cash, 40L, 50L, 10L, 60L)]
    [InlineData(100L, 40L, PaymentMethod.Upi, 60L, null, 0L, 0L)]
    [InlineData(100L, 0L, PaymentMethod.Cash, 99L, 100L, 1L, 1L)]
    [InlineData(100L, 1L, PaymentMethod.Cash, 99L, 100L, 1L, 0L)]
    public void PartialAndSplitPayments(
        long total,
        long paid,
        PaymentMethod method,
        long amount,
        long? tender,
        long expectedChange,
        long expectedRemaining)
    {
        Assert.Equal(
            new PaymentAmounts(amount, tender, expectedChange, expectedRemaining),
            PaymentCalculator.Calculate(total, paid, method, amount, tender, All));
    }

    [Theory]
    [InlineData(0L, 0L, 0L, 0L)]
    [InlineData(-1L, 0L, -1L, 0L)]
    [InlineData(100L, 100L, 1L, 1L)]
    [InlineData(100L, 40L, 61L, 61L)]
    [InlineData(100L, -1L, 100L, 100L)]
    [InlineData(100L, 0L, 0L, 0L)]
    [InlineData(100L, 0L, 101L, 101L)]
    [InlineData(100L, 0L, 100L, 99L)]
    [InlineData(100L, 0L, 100L, null)]
    [InlineData(100L, 0L, 100L, 100000000001L)]
    [InlineData(100000000001L, 0L, 100000000001L, 100000000001L)]
    public void InvalidAmounts(long total, long paid, long amount, long? tender)
        => Assert.Throws<ArgumentException>(() => PaymentCalculator.Calculate(total, paid, PaymentMethod.Cash, amount, tender, All));

    [Theory]
    [InlineData(PaymentMethod.Cash)]
    [InlineData(PaymentMethod.Upi)]
    [InlineData(PaymentMethod.DebitCard)]
    [InlineData(PaymentMethod.CreditCard)]
    [InlineData((PaymentMethod)99)]
    public void DisabledOrUnknownMethod(PaymentMethod method)
        => Assert.Throws<ArgumentException>(() => PaymentCalculator.Calculate(100, 0, method, 100, method == PaymentMethod.Cash ? 100L : null, new(false, false, false, false)));
}
