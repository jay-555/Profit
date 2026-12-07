namespace HospitalityOS.Application.Billing;

public enum DiscountKind { Fixed, Percentage }
public enum PayableRounding { None, NearestRupee }
public sealed record DiscountRule(DiscountKind Kind,long Value,long? MaximumMinor=null);
public sealed record CheckoutLine(GstInputLine Item,bool BillDiscountEligible,DiscountRule? ItemDiscount=null);
public sealed record CheckoutDiscount(Guid Id,long ItemMinor,long BillMinor);
public sealed record CheckoutCalculation(GstCalculation Calculation,IReadOnlyList<CheckoutDiscount> Discounts,long EnteredSubtotalMinor,long DiscountMinor,long RoundingMinor,long PayableMinor);

public static class CheckoutCalculator
{
    public const string CalculationVersion="checkout-discounts-v1";
    public static CheckoutCalculation Calculate(IReadOnlyList<CheckoutLine> lines,DiscountRule? billDiscount,int serviceBps,PayableRounding rounding)
    {
        ArgumentNullException.ThrowIfNull(lines);
        if(!Enum.IsDefined(rounding)) throw new ArgumentException("Invalid rounding.");
        if(lines.Count is < 1 or > 1000) throw new ArgumentOutOfRangeException(nameof(lines));
        var ordered=lines.OrderBy(x=>x.Item.Id).ToArray();
        var baseline=BillingCalculator.Calculate(ordered.Select(x=>new BillingInputLine(x.Item.Id,x.Item.UnitMinor,x.Item.ModifierMinor,x.Item.Quantity,0)).ToArray(),0,0);
        var gross=baseline.Lines.Select(x=>x.GrossMinor).ToArray();
        var item=ordered.Select((x,i)=>Resolve(x.ItemDiscount,gross[i])).ToArray();
        var weights=ordered.Select((x,i)=>x.BillDiscountEligible?gross[i]-item[i]:0).ToArray();
        var bill=Resolve(billDiscount,weights.Sum());
        var allocated=Allocate(bill,weights);
        // Preserve original quantities and prices: GST calculator receives explicit per-line discounts.
        var discounts=ordered.Select((x,i)=>new CheckoutDiscount(x.Item.Id,item[i],allocated[i])).ToArray();
        var gst=GstCalculator.CalculateAllocated(ordered.Select(x=>x.Item).ToArray(),discounts.ToDictionary(x=>x.Id,x=>checked(x.ItemMinor+x.BillMinor)),serviceBps);
        var payable=rounding==PayableRounding.NearestRupee?checked((gst.TotalMinor+50)/100*100):gst.TotalMinor;
        if(payable>BillingCalculator.MaximumMinor) throw new ArgumentOutOfRangeException(nameof(lines));
        return new(gst,Array.AsReadOnly(discounts),baseline.SubtotalMinor,checked(item.Sum()+bill),payable-gst.TotalMinor,payable);
    }

    private static long Resolve(DiscountRule? rule,long basis)
    {
        if(rule is null) return 0;
        if(!Enum.IsDefined(rule.Kind)||rule.Value<0||rule.MaximumMinor is < 0||
           (rule.Kind==DiscountKind.Percentage && rule.Value>10000))
            throw new ArgumentException("Invalid discount rule.");
        var amount=rule.Kind==DiscountKind.Fixed?rule.Value:
            checked((long)decimal.Round((decimal)basis*rule.Value/10000,0,MidpointRounding.AwayFromZero));
        if(rule.MaximumMinor is long cap) amount=Math.Min(amount,cap);
        if(amount>basis) throw new ArgumentException("Discount exceeds eligible amount.");
        return amount;
    }

    internal static long[] Allocate(long amount,long[] weights)
    {
        var result=new long[weights.Length];
        if(amount==0) return result;
        var sum=weights.Sum();
        if(sum<=0) throw new ArgumentException("No eligible amount.");
        var remainders=new decimal[weights.Length];
        for(var i=0;i<weights.Length;i++)
        {
            var product=(decimal)amount*weights[i];
            remainders[i]=product%sum;
            result[i]=(long)((product-remainders[i])/sum);
        }
        foreach(var i in Enumerable.Range(0,weights.Length).OrderByDescending(i=>remainders[i]).ThenBy(i=>i).Take(checked((int)(amount-result.Sum()))))
            result[i]++;
        return result;
    }
}
