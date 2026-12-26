using HospitalityOS.Application.Billing;
using Xunit;

namespace HospitalityOS.Application.Tests;

public sealed class CheckoutCalculatorTests
{
    private static CheckoutLine Line(int id,long amount,bool eligible=true,DiscountRule? discount=null) =>
        new(new GstInputLine(new Guid(id,0,0,new byte[8]),amount,0,1,new(GstTreatment.Exempt,GstPriceMode.Exclusive,0,0,0)),eligible,discount);

    [Fact]
    public void BillDiscountPreview_Applies_Outlet_Percentage()
    {
        var result=CheckoutCalculator.Calculate(new[]{Line(1,10000)},new(DiscountKind.Percentage,1000),0,PayableRounding.None);
        Assert.Equal(1000L,result.DiscountMinor);
        Assert.Equal(9000L,result.PayableMinor);
    }

    [Fact]
    public void ItemDiscountPrecedesEligibleCappedBillDiscount()
    {
        var r=CheckoutCalculator.Calculate(new[]{Line(1,10000,true,new(DiscountKind.Percentage,1000)),Line(2,10000,false)},new(DiscountKind.Percentage,2000,1000),0,PayableRounding.None);
        Assert.Equal(2000L,r.DiscountMinor);
        Assert.Equal(18000L,r.PayableMinor);
        Assert.Equal(1000L,r.Discounts[0].ItemMinor);
        Assert.Equal(1000L,r.Discounts[0].BillMinor);
        Assert.Equal(0L,r.Discounts[1].BillMinor);
        Assert.Equal(2000L,r.Calculation.Lines[0].DiscountMinor);
    }

    [Theory]
    [InlineData(1049,1000,-49)]
    [InlineData(1050,1100,50)]
    [InlineData(0,0,0)]
    [InlineData(49,0,-49)]
    public void NearestRupeeReconciles(long amount,long payable,long adjustment)
    {
        var r=CheckoutCalculator.Calculate(new[]{Line(1,amount)},null,0,PayableRounding.NearestRupee);
        Assert.Equal(payable,r.PayableMinor);
        Assert.Equal(adjustment,r.RoundingMinor);
        Assert.Equal(r.PayableMinor,r.Calculation.TotalMinor+r.RoundingMinor);
    }

    [Fact]
    public void FixedDiscountAllocationStableAcrossInputOrder()
    {
        var a=Line(1,100);var b=Line(2,100);
        var rule=new DiscountRule(DiscountKind.Fixed,1);
        var r=CheckoutCalculator.Calculate(new[]{b,a},rule,0,PayableRounding.None);
        Assert.Equal(1L,r.Discounts[0].BillMinor);
        Assert.Equal(199L,r.PayableMinor);
        Assert.Equal(r.Discounts.ToArray(),CheckoutCalculator.Calculate(new[]{a,b},rule,0,PayableRounding.None).Discounts.ToArray());
    }

    [Fact]
    public void DiscountChangesOnlyEligibleTaxableLine()
    {
        var a=Line(1,10000,true,new(DiscountKind.Fixed,1000));
        a=a with {Item=a.Item with {Policy=new(GstTreatment.IntraState,GstPriceMode.Exclusive,250,250,0)}};
        var r=CheckoutCalculator.Calculate(new[]{a,Line(2,10000,false)},new(DiscountKind.Fixed,1000),0,PayableRounding.None);
        Assert.Equal(8000L,r.Calculation.Lines[0].TaxableMinor);
        Assert.Equal(400L,r.Calculation.TaxMinor);
        Assert.Equal(18400L,r.PayableMinor);
    }

    [Theory]
    [InlineData(DiscountKind.Fixed,101)]
    [InlineData(DiscountKind.Fixed,-1)]
    [InlineData(DiscountKind.Percentage,10001)]
    public void InvalidDiscountRejected(DiscountKind kind,long value)
    {
        Assert.Throws<ArgumentException>(()=>CheckoutCalculator.Calculate(new[]{Line(1,100)},new(kind,value),0,PayableRounding.None));
    }

    [Fact]
    public void NoEligibleLinesRejectPositiveFixedDiscount()
    {
        Assert.Throws<ArgumentException>(()=>CheckoutCalculator.Calculate(new[]{Line(1,100,false)},new(DiscountKind.Fixed,1),0,PayableRounding.None));
    }
}
