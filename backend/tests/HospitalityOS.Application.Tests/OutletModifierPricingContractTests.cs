using HospitalityOS.Application.Abstractions.Tenancy;
using Xunit;
namespace HospitalityOS.Application.Tests;
public sealed class OutletModifierPricingContractTests
{
    [Fact] public void ModifierInheritsOrOverridesPerUnitPrice()
    {
        Assert.Equal(40m,OutletVariantRules.Price(40m,null));
        Assert.Equal(0m,OutletVariantRules.Price(40m,0m));
        Assert.Equal(1020m,2*(450m+OutletVariantRules.Price(40m,60m)));
    }
    [Fact] public void LocalAvailabilityCannotResurrectParentOrGlobalOption()
    {
        Assert.False(OutletVariantRules.Available(false,true,true));
        Assert.False(OutletVariantRules.Available(true,false,true));
        Assert.False(OutletVariantRules.Available(true,true,false));
        Assert.True(OutletVariantRules.Available(true,true,null));
    }
}
