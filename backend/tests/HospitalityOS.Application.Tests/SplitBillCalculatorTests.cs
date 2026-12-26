using HospitalityOS.Application.Billing;
using Xunit;

public sealed class SplitBillCalculatorTests
{
    private static readonly GstPolicy Gst = new(GstTreatment.IntraState, GstPriceMode.Exclusive, 250, 250, 0);

    [Fact]
    public void EqualPortionsAddUpToTheOriginalTotalIncludingPaise()
    {
        var (lines, totals) = Sample(naanQty: 2, dalQty: 1, rounding: -1);
        var portions = SplitBillCalculator.EqualPortions(lines, totals, 3);
        Assert.Equal(3, portions.Count);
        Assert.Equal(totals.TotalMinor, portions.Sum(p => p.Totals.TotalMinor));
        Assert.Equal(totals.TaxMinor, portions.Sum(p => p.Totals.TaxMinor));
        Assert.Equal(totals.TaxableMinor, portions.Sum(p => p.Totals.TaxableMinor));
        Assert.Equal(totals.RoundingMinor, portions.Sum(p => p.Totals.RoundingMinor));
        Assert.All(portions, p => Assert.Equal(2, p.Lines.Count));
        Assert.Equal(2, portions.Sum(p => p.Lines.Single(l => l.Line.ItemName == "Butter Naan").Line.SoldQuantity ?? 0));
        Assert.Equal(1, portions.Sum(p => p.Lines.Single(l => l.Line.ItemName == "Dal Makhani").Line.SoldQuantity ?? 0));
        Assert.True(portions.Max(p => p.Totals.TotalMinor) - portions.Min(p => p.Totals.TotalMinor) <= 3);
    }

    [Fact]
    public void ItemSplitMovesPartOfAQuantityAndKeepsTheOriginalTotal()
    {
        var (lines, totals) = Sample(naanQty: 3, dalQty: 1, rounding: 0);
        var naan = lines.Single(l => l.Line.ItemName == "Butter Naan").Line.OrderItemId;
        var dal = lines.Single(l => l.Line.ItemName == "Dal Makhani").Line.OrderItemId;
        var portions = SplitBillCalculator.ByItem(lines, totals, 2,
        [
            new(naan, 0, 1),
            new(naan, 1, 2),
            new(dal, 1, 1)
        ]);
        Assert.Equal(totals.TotalMinor, portions.Sum(p => p.Totals.TotalMinor));
        Assert.Equal(1, portions[0].Lines.Single().Line.Quantity);
        Assert.Equal(2, portions[1].Lines.Single(l => l.Line.OrderItemId == naan).Line.Quantity);
        Assert.Equal(1, portions[1].Lines.Single(l => l.Line.OrderItemId == dal).Line.Quantity);
        Assert.Equal(3, portions.Sum(p => p.Lines.Where(l => l.Line.OrderItemId == naan).Sum(l => l.Line.Quantity)));
    }

    [Fact]
    public void ItemSplitRejectsUnassignedQuantity()
    {
        var (lines, totals) = Sample(naanQty: 2, dalQty: 1, rounding: 0);
        var naan = lines[0].Line.OrderItemId;
        Assert.Throws<ArgumentException>(() => SplitBillCalculator.ByItem(lines, totals, 2, [new(naan, 0, 1)]));
    }

    private static (SessionBillLine[] Lines, BillTotals Totals) Sample(int naanQty, int dalQty, int rounding)
    {
        var naan = Line("Butter Naan", naanQty, 6000);
        var dal = Line("Dal Makhani", dalQty, 24000);
        var lines = new[] { naan, dal };
        var taxable = lines.Sum(l => l.Line.TaxableMinor);
        var tax = lines.Sum(l => l.Line.TaxMinor);
        var total = taxable + tax + rounding;
        return (lines, new(lines.Sum(l => l.Line.GrossMinor), 0, 0, taxable, tax, rounding, total));
    }

    private static SessionBillLine Line(string name, int quantity, long unit)
    {
        var gross = unit * quantity;
        var cgst = (long)decimal.Round(gross * 250 / 10000m, 0, MidpointRounding.AwayFromZero);
        var sgst = cgst;
        var tax = cgst + sgst;
        var id = Guid.NewGuid();
        return new(Guid.NewGuid(), new(id, name, null, quantity, unit, 0, [], gross, 0, 0, true, 0, gross, tax, gross + tax, Gst,
            [new("CGST", 250, cgst), new("SGST", 250, sgst)]));
    }
}
