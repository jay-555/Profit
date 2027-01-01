using HospitalityOS.Application.Billing;
using Xunit;

namespace HospitalityOS.Application.Tests;

public sealed class BillingFinancialRegressionTests
{
    [Fact]
    public void SeededMixedModeBillsReconcileAndArePermutationInvariant()
    {
        var random = new Random(11205);
        for (var trial = 0; trial < 500; trial++)
        {
            var lines = Enumerable.Range(1, random.Next(1, 21)).Select(i =>
            {
                var mode = (GstPriceMode)random.Next(2);
                var policy = random.Next(3) switch
                {
                    0 => new GstPolicy(GstTreatment.Exempt, mode, 0, 0, 0),
                    1 => new GstPolicy(GstTreatment.IntraState, mode, 250, 250, 0),
                    _ => new GstPolicy(GstTreatment.InterState, mode, 0, 0, 1800)
                };
                return new CheckoutLine(new GstInputLine(new Guid(i,0,0,new byte[8]),random.Next(0,100000),random.Next(0,5000),random.Next(1,10),policy),
                    random.Next(2)==0,new DiscountRule(DiscountKind.Percentage,random.Next(0,10001)));
            }).ToArray();
            var rule = new DiscountRule(DiscountKind.Percentage,random.Next(0,10001),random.Next(0,100000));
            var service = random.Next(0,1001);
            var rounding = (PayableRounding)random.Next(2);
            var r = CheckoutCalculator.Calculate(lines,rule,service,rounding);
            var reversed = CheckoutCalculator.Calculate(lines.Reverse().ToArray(),rule,service,rounding);
            Assert.Equal(r.PayableMinor,reversed.PayableMinor);
            Assert.Equal(r.Discounts.ToArray(),reversed.Discounts.ToArray());
            Assert.Equal(r.EnteredSubtotalMinor,r.Calculation.Lines.Sum(x=>x.GrossMinor));
            Assert.Equal(r.DiscountMinor,r.Discounts.Sum(x=>x.ItemMinor+x.BillMinor));
            Assert.Equal(r.DiscountMinor,r.Calculation.Lines.Sum(x=>x.DiscountMinor));
            Assert.Equal(r.Calculation.ServiceMinor,r.Calculation.Lines.Sum(x=>x.ServiceMinor));
            Assert.Equal(r.Calculation.TaxMinor,r.Calculation.Lines.Sum(x=>x.Components.Sum(c=>c.AmountMinor)));
            Assert.Equal(r.Calculation.TotalMinor,r.Calculation.Lines.Sum(x=>x.TotalMinor));
            Assert.Equal(r.PayableMinor,r.Calculation.TaxableMinor+r.Calculation.TaxMinor+r.RoundingMinor);
            Assert.InRange(r.PayableMinor,0L,BillingCalculator.MaximumMinor);
            Assert.InRange(r.RoundingMinor,-49L,50L);
            if(rounding==PayableRounding.NearestRupee) Assert.Equal(0L,r.PayableMinor%100);
            foreach(var line in r.Calculation.Lines)
            {
                var original=lines.Single(x=>x.Item.Id==line.Id);
                var d=r.Discounts.Single(x=>x.Id==line.Id);
                Assert.InRange(line.DiscountMinor,0L,line.GrossMinor);
                if(!original.BillDiscountEligible) Assert.Equal(0L,d.BillMinor);
                Assert.Equal(line.TotalMinor,line.TaxableMinor+line.Components.Sum(c=>c.AmountMinor));
                Assert.Equal(line.GrossMinor-line.DiscountMinor+line.ServiceMinor,
                    line.Policy.PriceMode==GstPriceMode.Inclusive?line.TotalMinor:line.TaxableMinor);
            }
        }
    }
}
