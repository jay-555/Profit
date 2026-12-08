namespace HospitalityOS.Application.Billing;

// Pure calculation; callers must obtain prices and approved tax policy from trusted server data.
public sealed record BillingInputLine(Guid Id, long UnitMinor, long ModifierMinor, int Quantity, int TaxBasisPoints);
public sealed record BillingCalculatedLine(Guid Id, long GrossMinor, long DiscountMinor, long ServiceMinor, long TaxMinor, long TotalMinor);
public sealed record BillingCalculation(IReadOnlyList<BillingCalculatedLine> Lines, long SubtotalMinor, long DiscountMinor, long ServiceMinor, long TaxMinor, long TotalMinor);

public static class BillingCalculator
{
    public const string CalculationVersion = "exclusive-line-half-up-v1";
    public const long MaximumMinor = 100_000_000_000L;
    // Tax-exclusive only. Service charge is included in taxable base by this explicit policy.
    public static BillingCalculation Calculate(IReadOnlyList<BillingInputLine> lines, long discountMinor, int serviceBasisPoints)
    {
        ArgumentNullException.ThrowIfNull(lines);
        if (lines.Count is < 1 or > 1000 || serviceBasisPoints is < 0 or > 10000)
            throw new ArgumentOutOfRangeException(nameof(lines));
        var ordered = lines.OrderBy(x => x.Id).ToArray();
        if (ordered.Select(x => x.Id).Distinct().Count() != ordered.Length)
            throw new ArgumentException("Duplicate line identifiers.", nameof(lines));
        var gross = ordered.Select(x =>
        {
            if (x.Id == Guid.Empty || x.UnitMinor < 0 || x.UnitMinor > MaximumMinor ||
                x.ModifierMinor < 0 || x.ModifierMinor > MaximumMinor ||
                x.Quantity is < 1 or > 99 || x.TaxBasisPoints is < 0 or > 10000)
                throw new ArgumentOutOfRangeException(nameof(lines));
            return checked((x.UnitMinor + x.ModifierMinor) * x.Quantity);
        }).ToArray();
        var subtotal = gross.Sum();
        if (subtotal > MaximumMinor || discountMinor < 0 || discountMinor > subtotal)
            throw new ArgumentOutOfRangeException(nameof(discountMinor));
        var discounts = Allocate(discountMinor, gross);
        var net = gross.Select((g,i) => g-discounts[i]).ToArray();
        var service = RoundRate(subtotal-discountMinor, serviceBasisPoints);
        var services = Allocate(service, net);
        var result = ordered.Select((x,i) =>
        {
            var taxable = checked(net[i]+services[i]);
            var tax = RoundRate(taxable,x.TaxBasisPoints);
            return new BillingCalculatedLine(x.Id,gross[i],discounts[i],services[i],tax,checked(taxable+tax));
        }).ToArray();
        var total = result.Sum(x=>x.TotalMinor);
        if (total > MaximumMinor) throw new ArgumentOutOfRangeException(nameof(lines),"Total exceeds supported bound.");
        return new BillingCalculation(Array.AsReadOnly(result),subtotal,discountMinor,service,result.Sum(x=>x.TaxMinor),total);
    }

    private static long RoundRate(long amount,int basisPoints) =>
        checked((long)decimal.Round((decimal)amount*basisPoints/10000m,0,MidpointRounding.AwayFromZero));

    // Largest remainder, ties resolved by stable line ID ordering.
    private static long[] Allocate(long amount,long[] weights)
    {
        var result = new long[weights.Length];
        if (amount == 0) return result;
        var sum = weights.Sum();
        if (sum <= 0) throw new InvalidOperationException("Cannot allocate against zero weight.");
        var remainders = new decimal[weights.Length];
        for (var i=0;i<weights.Length;i++)
        {
            var product=(decimal)amount*weights[i];
            result[i]=(long)decimal.Floor(product/sum);
            remainders[i]=product%sum;
        }
        var remaining=amount-result.Sum();
        foreach(var i in Enumerable.Range(0,weights.Length).OrderByDescending(i=>remainders[i]).ThenBy(i=>i).Take(checked((int)remaining)))
            result[i]++;
        return result;
    }
}
