using HospitalityOS.Application.Services;
using Xunit;

namespace HospitalityOS.Application.Tests;

public class BillingPreviewTests
{
    [Fact]
    public void Exclusive_ordinary_restaurant_with_discount()
    {
        var bill = BillingPreview.Calculate(new(1000m, "percent", 10m, "ordinary"), "regular", "exclusive");
        Assert.Equal(900m, bill.NetAmount);
        Assert.Equal(22.50m, bill.Cgst);
        Assert.Equal(22.50m, bill.Sgst);
        Assert.Equal(945m, bill.Total);
    }

    [Fact]
    public void Inclusive_preserves_discounted_total()
    {
        var bill = BillingPreview.Calculate(new(1050m, "fixed", 0m, "ordinary"), "regular", "inclusive");
        Assert.Equal(1000m, bill.NetAmount);
        Assert.Equal(1050m, bill.Total);
    }

    [Fact]
    public void Specified_premises_uses_eighteen_percent()
        => Assert.Equal(1180m, BillingPreview.Calculate(new(1000m, "fixed", 0m, "specified"), "regular", "exclusive").Total);

    [Fact]
    public void Composition_does_not_collect_customer_gst()
    {
        var bill = BillingPreview.Calculate(new(1000m, "fixed", 0m, "specified"), "composition", "exclusive");
        Assert.Equal(0m, bill.Cgst + bill.Sgst);
        Assert.Equal(1000m, bill.Total);
    }

    [Fact]
    public void Rejects_excess_discount_and_missing_classification()
    {
        Assert.Throws<ArgumentException>(() => BillingPreview.Calculate(new(100m, "fixed", 101m, "ordinary"), "regular", "exclusive"));
        Assert.Throws<ArgumentException>(() => BillingPreview.Calculate(new(100m, "fixed", 0m, null), "regular", "exclusive"));
    }

    [Fact]
    public void Rounded_components_reconcile()
    {
        var bill = BillingPreview.Calculate(new(0.30m, "fixed", 0m, "ordinary"), "regular", "inclusive");
        Assert.Equal(bill.Total, bill.NetAmount + bill.Cgst + bill.Sgst);
        Assert.Equal(0.30m, bill.Total);
    }
}
