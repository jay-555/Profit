using HospitalityOS.Application.Abstractions.Tenancy;
using Xunit;
namespace HospitalityOS.Application.Tests;
public sealed class OutletVariantRulesTests
{
    [Fact] public void InheritanceAndZero(){Assert.Equal(450m,OutletVariantRules.Price(450m,null));Assert.Equal(0m,OutletVariantRules.Price(450m,0));Assert.Equal(480m,OutletVariantRules.Price(450m,480));}
    [Fact] public void PriceLimits(){Assert.True(OutletVariantRules.ValidPrice(null));Assert.True(OutletVariantRules.ValidPrice(99999999.99m));Assert.False(OutletVariantRules.ValidPrice(-1));Assert.False(OutletVariantRules.ValidPrice(100000000));Assert.False(OutletVariantRules.ValidPrice(1.001m));}
    [Fact] public void GlobalAndParentRestrictionsWin(){Assert.True(OutletVariantRules.Available(true,true,null));Assert.False(OutletVariantRules.Available(false,true,true));Assert.False(OutletVariantRules.Available(true,false,true));Assert.False(OutletVariantRules.Available(true,true,false));}
}
