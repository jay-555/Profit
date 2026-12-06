namespace HospitalityOS.Application.Services;

public sealed record BillingPreviewInput(decimal Amount, string DiscountKind, decimal DiscountValue, string? Classification);
public sealed record BillingPreviewResult(decimal Amount, decimal Discount, decimal NetAmount, decimal Rate, decimal Cgst, decimal Sgst, decimal Total, string Scheme, string TaxMode);

public static class BillingPreview
{
    private static decimal Money(decimal value) => Math.Round(value, 2, MidpointRounding.AwayFromZero);

    // Single-rate, intra-state restaurant service in an Indian state only.
    public static BillingPreviewResult Calculate(BillingPreviewInput input, string scheme, string taxMode)
    {
        if (input.Amount < 0 || input.Amount > 10000000m || input.Amount != Money(input.Amount))
            throw new ArgumentException("Enter an amount from 0 to 10000000 with at most two decimal places.");
        if (input.DiscountValue < 0 || input.DiscountValue != Money(input.DiscountValue))
            throw new ArgumentException("Enter a non-negative discount with at most two decimal places.");
        var discount = input.DiscountKind switch
        {
            "fixed" when input.DiscountValue <= input.Amount => input.DiscountValue,
            "percent" when input.DiscountValue <= 100 => Money(input.Amount * input.DiscountValue / 100),
            _ => throw new ArgumentException("Invalid discount type or value.")
        };
        var rate = scheme switch
        {
            "composition" => 0m,
            "regular" => input.Classification switch
            {
                "ordinary" => 5m,
                "specified" => 18m,
                _ => throw new ArgumentException("Confirm the applicable restaurant classification.")
            },
            _ => throw new ArgumentException("Unsupported GST scheme.")
        };
        if (taxMode is not ("inclusive" or "exclusive"))
            throw new ArgumentException("Unsupported pricing mode.");
        var afterDiscount = input.Amount - discount;
        var net = taxMode == "inclusive" ? Money(afterDiscount / (1 + rate / 100)) : afterDiscount;
        var tax = taxMode == "inclusive" ? afterDiscount - net : Money(net * rate / 100);
        var cgst = Money(tax / 2);
        var sgst = tax - cgst;
        return new(input.Amount, discount, net, rate, cgst, sgst, net + tax, scheme, taxMode);
    }
}
