using HospitalityOS.Application.Billing;
using Xunit;

namespace HospitalityOS.Application.Tests;

public sealed class BillingCalculatorTests
{
    private static readonly Guid A=Guid.Parse("00000000-0000-0000-0000-000000000001");
    private static readonly Guid B=Guid.Parse("00000000-0000-0000-0000-000000000002");

    [Fact]
    public void MixedRatesModifiersDiscountAndServiceReconcile()
    {
        var r=BillingCalculator.Calculate(new[]{new BillingInputLine(A,10000,2500,2,500),new BillingInputLine(B,10000,0,1,1800)},3500,1000);
        Assert.Equal(35000L,r.SubtotalMinor);
        Assert.Equal(3500L,r.DiscountMinor);
        Assert.Equal(3150L,r.ServiceMinor);
        Assert.Equal(3020L,r.TaxMinor);
        Assert.Equal(37670L,r.TotalMinor);
        Assert.Equal(r.TotalMinor,r.Lines.Sum(x=>x.TotalMinor));
    }

    [Fact]
    public void RemainderTieUsesStableIdAndHalfUpTax()
    {
        var a=new BillingInputLine(A,11,0,1,500);
        var b=new BillingInputLine(B,11,0,1,500);
        var r=BillingCalculator.Calculate(new[]{b,a},1,0);
        Assert.Equal(A,r.Lines[0].Id);
        Assert.Equal(1L,r.Lines[0].DiscountMinor);
        Assert.Equal(0L,r.Lines[1].DiscountMinor);
        Assert.Equal(2L,r.TaxMinor);
        Assert.Equal(23L,r.TotalMinor);
        Assert.Equal(r.Lines.ToArray(),BillingCalculator.Calculate(new[]{a,b},1,0).Lines.ToArray());
    }

    [Fact]
    public void ZeroAndFullyDiscountedBillsHaveNoCharges()
    {
        Assert.Equal(0L,BillingCalculator.Calculate(new[]{new BillingInputLine(A,0,0,1,500)},0,1000).TotalMinor);
        Assert.Equal(0L,BillingCalculator.Calculate(new[]{new BillingInputLine(A,100,0,1,500)},100,1000).TotalMinor);
    }

    [Theory]
    [InlineData(-1,1,500,0,0)]
    [InlineData(100,0,500,0,0)]
    [InlineData(100,1,-1,0,0)]
    [InlineData(100,1,10001,0,0)]
    [InlineData(100,1,500,101,0)]
    [InlineData(100,1,500,0,-1)]
    public void InvalidInputsRejected(long unit,int quantity,int tax,long discount,int service)
    {
        Assert.Throws<ArgumentOutOfRangeException>(()=>BillingCalculator.Calculate(new[]{new BillingInputLine(A,unit,0,quantity,tax)},discount,service));
    }

    [Fact]
    public void DuplicateIdsAndExcessTotalsRejected()
    {
        var line=new BillingInputLine(A,100,0,1,0);
        Assert.Throws<ArgumentException>(()=>BillingCalculator.Calculate(new[]{line,line},0,0));
        Assert.Throws<ArgumentOutOfRangeException>(()=>BillingCalculator.Calculate(new[]{line with {UnitMinor=BillingCalculator.MaximumMinor,TaxBasisPoints=500}},0,0));
    }
}
