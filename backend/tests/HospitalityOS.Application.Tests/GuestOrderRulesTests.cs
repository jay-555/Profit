using HospitalityOS.Application.Abstractions.Tenancy;
using Xunit;

namespace HospitalityOS.Application.Tests;

public sealed class GuestOrderRulesTests
{
    private static readonly Guid Tea = Guid.NewGuid(), Pizza = Guid.NewGuid(), Small = Guid.NewGuid(), Large = Guid.NewGuid();
    private static readonly Guid Thin = Guid.NewGuid(), Thick = Guid.NewGuid(), Cheese = Guid.NewGuid();

    private static readonly GuestMenu Menu = new("Fixture", "Main", "1", "INR", null, [new(Guid.NewGuid(), "All",
    [
        new(Tea, "Tea", null, "veg", false, 20m, [], []),
        new(Pizza, "Pizza", null, "veg", true, 0m, [new(Small, "Small", 150m), new(Large, "Large", 250m)],
        [
            new(Guid.NewGuid(), "Crust", 1, 1, [new(Thin, "Thin", 0m, "veg"), new(Thick, "Thick", 30m, "veg")]),
            new(Guid.NewGuid(), "Extras", 0, 2, [new(Cheese, "Cheese", 40.50m, "veg")])
        ])
    ])]);

    private static GuestOrderLine Line(Guid item, Guid? variant = null, int quantity = 1, string? notes = null, params Guid[] options) =>
        new(item, variant, options, quantity, notes);

    private static GuestOrderSubmission Order(params GuestOrderLine[] lines) => new(Guid.NewGuid(), lines, 0m);

    [Fact]
    public void Price_UsesTheMenuPriceOfTheSizeAndAddOns()
    {
        var priced = GuestOrderRules.Price(Menu, [Line(Tea, quantity: 3), Line(Pizza, Large, 2, null, Thick, Cheese)])!;
        Assert.Equal(20m, priced[0].UnitPrice);
        Assert.Equal(320.50m, priced[1].UnitPrice);
        Assert.Equal("Large", priced[1].VariantName);
        Assert.Equal(["Thick", "Cheese"], priced[1].OptionNames);
        Assert.Equal(701m, GuestOrderRules.Subtotal(priced));
    }

    [Fact]
    public void Price_RefusesAnythingTheMenuDoesNotOffer()
    {
        Assert.Null(GuestOrderRules.Price(Menu, [Line(Guid.NewGuid())]));
        Assert.Null(GuestOrderRules.Price(Menu, [Line(Tea, Small)]));
        Assert.Null(GuestOrderRules.Price(Menu, [Line(Tea, null, 1, null, Cheese)]));
        Assert.Null(GuestOrderRules.Price(Menu, [Line(Pizza, null, 1, null, Thin)]));
        Assert.Null(GuestOrderRules.Price(Menu, [Line(Pizza, Small)]));
        Assert.Null(GuestOrderRules.Price(Menu, [Line(Pizza, Small, 1, null, Thin, Thick)]));
    }

    [Fact]
    public void Problem_AcceptsAnOrdinaryOrder() => Assert.Null(GuestOrderRules.Problem(Order(Line(Tea, notes: "Less sugar"))));

    [Fact]
    public void Problem_RefusesOrdersOutsideTheLimits()
    {
        Assert.NotNull(GuestOrderRules.Problem(Order()));
        Assert.NotNull(GuestOrderRules.Problem(Order(Enumerable.Repeat(Line(Tea), 21).ToArray())));
        Assert.NotNull(GuestOrderRules.Problem(Order(Line(Tea, quantity: 0))));
        Assert.NotNull(GuestOrderRules.Problem(Order(Line(Tea, quantity: 21))));
        Assert.NotNull(GuestOrderRules.Problem(Order(Line(Tea, notes: new string('a', 201)))));
        Assert.NotNull(GuestOrderRules.Problem(Order(Line(Tea, notes: "one\ntwo"))));
        Assert.NotNull(GuestOrderRules.Problem(Order(Line(Pizza, Small, 1, null, Thin, Thin))));
        Assert.NotNull(GuestOrderRules.Problem(Order(Line(Tea)) with { RequestId = Guid.Empty }));
    }

    [Fact]
    public void GuestKey_IsStoredOnlyAsAHash()
    {
        var key = new string('a', 64);
        Assert.True(GuestKey.Valid(key));
        Assert.False(GuestKey.Valid(key.ToUpperInvariant()));
        Assert.False(GuestKey.Valid("short"));
        Assert.Matches("^[0-9a-f]{64}$", GuestKey.Hash(key));
        Assert.NotEqual(key, GuestKey.Hash(key));
    }
}
