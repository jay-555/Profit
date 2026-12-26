namespace HospitalityOS.Application.Billing;

public enum GstTreatment { Exempt, IntraState, InterState, ZeroRated }
public enum GstPriceMode { Exclusive, Inclusive }
public sealed record GstPolicy(GstTreatment Treatment, GstPriceMode PriceMode, int CgstBps, int SgstBps, int IgstBps);
public sealed record GstInputLine(Guid Id,long UnitMinor,long ModifierMinor,int Quantity,GstPolicy Policy);
public sealed record GstComponent(string Code,int RateBps,long AmountMinor);
public sealed record GstLine(Guid Id,GstPolicy Policy,long GrossMinor,long DiscountMinor,long ServiceMinor,long TaxableMinor,IReadOnlyList<GstComponent> Components,long TotalMinor);
public sealed record GstCalculation(IReadOnlyList<GstLine> Lines,long SubtotalMinor,long DiscountMinor,long ServiceMinor,long TaxableMinor,long TaxMinor,long TotalMinor);

public static class GstCalculator
{
    public const string CalculationVersion="gst-components-v1";

    // Policies must be resolved from trusted server configuration, not request-supplied rates.
    // Service charge, when explicitly enabled, follows the line's price mode and tax treatment.
    public static GstCalculation Calculate(IReadOnlyList<GstInputLine> lines,long discountMinor,int serviceBps)
    {
        ArgumentNullException.ThrowIfNull(lines);
        if(lines.Count is < 1 or > 1000) throw new ArgumentOutOfRangeException(nameof(lines));
        foreach(var line in lines) Validate(line.Policy);
        var policies=lines.ToDictionary(x=>x.Id,x=>x.Policy);
        var allocation=BillingCalculator.Calculate(lines.Select(x=>new BillingInputLine(x.Id,x.UnitMinor,x.ModifierMinor,x.Quantity,0)).ToArray(),discountMinor,serviceBps);
        return CalculateAllocated(lines,allocation.Lines.ToDictionary(x=>x.Id,x=>x.DiscountMinor),serviceBps);
    }

    internal static GstCalculation CalculateAllocated(IReadOnlyList<GstInputLine> lines,IReadOnlyDictionary<Guid,long> discounts,int serviceBps)
    {
        foreach(var line in lines) Validate(line.Policy);
        var policies=lines.ToDictionary(x=>x.Id,x=>x.Policy);
        var baseline=BillingCalculator.Calculate(lines.Select(x=>new BillingInputLine(x.Id,x.UnitMinor,x.ModifierMinor,x.Quantity,0)).ToArray(),0,0);
        if(discounts.Count!=baseline.Lines.Count || baseline.Lines.Any(x=>!discounts.TryGetValue(x.Id,out var d)||d<0||d>x.GrossMinor))
            throw new ArgumentException("Invalid allocated discounts.");
        if(serviceBps is < 0 or > 10000) throw new ArgumentOutOfRangeException(nameof(serviceBps));
        var discountMinor=discounts.Values.Sum();
        var net=baseline.Lines.Select(x=>x.GrossMinor-discounts[x.Id]).ToArray();
        var service=checked((long)decimal.Round((decimal)net.Sum()*serviceBps/10000,0,MidpointRounding.AwayFromZero));
        var services=CheckoutCalculator.Allocate(service,net);
        var result=baseline.Lines.Select((original,lineIndex)=>
        {
            var line=original with {DiscountMinor=discounts[original.Id],ServiceMinor=services[lineIndex]};
            var policy=policies[line.Id];
            var amount=checked(line.GrossMinor-line.DiscountMinor+line.ServiceMinor);
            var rates=new[]{("CGST",policy.CgstBps),("SGST",policy.SgstBps),("IGST",policy.IgstBps)}.Where(x=>x.Item2>0).ToArray();
            var rate=rates.Sum(x=>x.Item2);
            long Round(decimal x)=>checked((long)decimal.Round(x,0,MidpointRounding.AwayFromZero));
            var components=new List<GstComponent>();
            if(policy.PriceMode==GstPriceMode.Inclusive && rate>0)
            {
                // Round total embedded tax once; distribute residual paise by largest remainder.
                var denominator=10000+rate;
                var target=Round((decimal)amount*rate/denominator);
                var parts=rates.Select(x=>(long)((decimal)amount*x.Item2/denominator)).ToArray();
                var remaining=target-parts.Sum();
                foreach(var i in Enumerable.Range(0,rates.Length).OrderByDescending(i=>(decimal)amount*rates[i].Item2%denominator).ThenBy(i=>i).Take(checked((int)remaining))) parts[i]++;
                for(var i=0;i<rates.Length;i++) components.Add(new(rates[i].Item1,rates[i].Item2,parts[i]));
            }
            else
            {
                foreach(var (code,bps) in rates) components.Add(new(code,bps,Round((decimal)amount*bps/10000)));
            }
            var tax=components.Sum(x=>x.AmountMinor);
            var inclusive=policy.PriceMode==GstPriceMode.Inclusive;
            return new GstLine(line.Id,policy,line.GrossMinor,line.DiscountMinor,line.ServiceMinor,inclusive?amount-tax:amount,components.AsReadOnly(),inclusive?amount:checked(amount+tax));
        }).ToArray();
        var total=result.Sum(x=>x.TotalMinor);
        if(total>BillingCalculator.MaximumMinor) throw new ArgumentOutOfRangeException(nameof(lines));
        return new(Array.AsReadOnly(result),baseline.SubtotalMinor,discountMinor,service,result.Sum(x=>x.TaxableMinor),result.Sum(x=>x.Components.Sum(c=>c.AmountMinor)),total);
    }

    private static void Validate(GstPolicy policy)
    {
        ArgumentNullException.ThrowIfNull(policy);
        if(!Enum.IsDefined(policy.PriceMode) || !Enum.IsDefined(policy.Treatment) ||
           policy.CgstBps is < 0 or > 10000 || policy.SgstBps is < 0 or > 10000 || policy.IgstBps is < 0 or > 10000 ||
           policy.CgstBps+policy.SgstBps+policy.IgstBps>10000)
            throw new ArgumentException("Invalid GST policy.");
        var valid=policy.Treatment switch
        {
            GstTreatment.Exempt or GstTreatment.ZeroRated => policy.CgstBps==0 && policy.SgstBps==0 && policy.IgstBps==0,
            GstTreatment.IntraState => policy.CgstBps>0 && policy.CgstBps==policy.SgstBps && policy.IgstBps==0,
            GstTreatment.InterState => policy.CgstBps==0 && policy.SgstBps==0 && policy.IgstBps>0,
            _=>false
        };
        if(!valid) throw new ArgumentException("Inconsistent GST components.");
    }
}
