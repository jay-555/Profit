using HospitalityOS.Application.Billing;
using Xunit;

public sealed class BillQuotePolicyTests
{
    private static BillQuoteRequest One(Guid? menu = null, long unit = 100, int quantity = 1, Guid? session = null)
        => new(session, [new(menu, unit, quantity)]);

    [Fact]
    public void AcceptsANewOrderARunningOrderAndAnOpenItem()
    {
        Assert.True(BillQuotePolicy.Valid(new(null, [])));
        Assert.True(BillQuotePolicy.Valid(One()));
        Assert.True(BillQuotePolicy.Valid(One(Guid.NewGuid(), session: Guid.NewGuid())));
    }

    [Fact]
    public void RefusesWhatNoOrderScreenSends()
    {
        Assert.False(BillQuotePolicy.Valid(new(null, null!)));
        Assert.False(BillQuotePolicy.Valid(One(Guid.Empty)));
        Assert.False(BillQuotePolicy.Valid(One(unit: -1)));
        Assert.False(BillQuotePolicy.Valid(One(quantity: 0)));
        Assert.False(BillQuotePolicy.Valid(One(quantity: 100)));
        Assert.False(BillQuotePolicy.Valid(One(session: Guid.Empty)));
        Assert.False(BillQuotePolicy.Valid(new(null, Enumerable.Range(0, 201).Select(_ => new BillQuoteLine(null, 1, 1)).ToArray())));
    }
}
