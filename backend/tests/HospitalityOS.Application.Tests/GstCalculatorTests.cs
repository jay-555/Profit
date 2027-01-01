using HospitalityOS.Application.Billing;
using Xunit;

namespace HospitalityOS.Application.Tests;

public sealed class GstCalculatorTests
{
    private static readonly Guid A=Guid.Parse("00000000-0000-0000-0000-000000000001");
    private static readonly Guid B=Guid.Parse("00000000-0000-0000-0000-000000000002");
    private static GstPolicy Local(GstPriceMode mode)=>new(GstTreatment.IntraState,mode,250,250,0);

    [Theory]
    [InlineData(GstPriceMode.Exclusive,10000,10000,500,10500)]
    [InlineData(GstPriceMode.Inclusive,10500,10000,500,10500)]
    public void LocalComponentsReconcile(GstPriceMode mode,long gross,long taxable,long tax,long total)
    {
        var r=GstCalculator.Calculate(new[]{new GstInputLine(A,gross,0,1,Local(mode))},0,0);
        Assert.Equal(taxable,r.TaxableMinor);
        Assert.Equal(tax,r.TaxMinor);
        Assert.Equal(total,r.TotalMinor);
        Assert.Collection(r.Lines[0].Components,c=>{Assert.Equal("CGST",c.Code);Assert.Equal(250L,c.AmountMinor);},c=>{Assert.Equal("SGST",c.Code);Assert.Equal(250L,c.AmountMinor);});
    }

    [Fact]
    public void InclusiveResidualIsDeterministic()
    {
        var r=GstCalculator.Calculate(new[]{new GstInputLine(A,11,0,1,Local(GstPriceMode.Inclusive))},0,0);
        Assert.Equal(11L,r.TotalMinor);
        Assert.Equal(10L,r.TaxableMinor);
        Assert.Equal(1L,r.Lines[0].Components[0].AmountMinor);
        Assert.Equal(0L,r.Lines[0].Components[1].AmountMinor);
    }

    [Fact]
    public void MixedTreatmentDiscountAndService()
    {
        var r=GstCalculator.Calculate(new[]{
            new GstInputLine(A,10000,0,1,new(GstTreatment.InterState,GstPriceMode.Exclusive,0,0,1800)),
            new GstInputLine(B,10000,0,1,new(GstTreatment.Exempt,GstPriceMode.Inclusive,0,0,0))},2000,1000);
        Assert.Equal(1800L,r.ServiceMinor);
        Assert.Equal(1782L,r.TaxMinor);
        Assert.Equal(21582L,r.TotalMinor);
        Assert.Equal(r.TotalMinor,r.TaxableMinor+r.TaxMinor);
        Assert.Empty(r.Lines[1].Components);
        Assert.Equal("IGST",Assert.Single(r.Lines[0].Components).Code);
    }

    [Theory]
    [InlineData(GstTreatment.IntraState,250,250,500)]
    [InlineData(GstTreatment.IntraState,250,500,0)]
    [InlineData(GstTreatment.InterState,250,0,500)]
    [InlineData(GstTreatment.Exempt,0,0,500)]
    [InlineData(GstTreatment.ZeroRated,0,0,500)]
    [InlineData(GstTreatment.InterState,0,0,-1)]
    public void RejectInconsistentPolicy(GstTreatment treatment,int cgst,int sgst,int igst)
    {
        Assert.Throws<ArgumentException>(()=>GstCalculator.Calculate(new[]{new GstInputLine(A,100,0,1,new(treatment,GstPriceMode.Exclusive,cgst,sgst,igst))},0,0));
    }

    [Fact]
    public void ZeroRatedAndFullyDiscountedRemainZeroTax()
    {
        var r=GstCalculator.Calculate(new[]{new GstInputLine(A,100,0,1,new(GstTreatment.ZeroRated,GstPriceMode.Exclusive,0,0,0)),new GstInputLine(B,100,0,1,Local(GstPriceMode.Inclusive))},200,1000);
        Assert.Equal(0L,r.TotalMinor);
        Assert.Equal(0L,r.TaxMinor);
        Assert.Empty(r.Lines[0].Components);
    }
}
