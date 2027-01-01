using HospitalityOS.Application.Abstractions.Tenancy;
using Xunit;
namespace HospitalityOS.Application.Tests;
public sealed class OrderModifierPricingTests
{
    [Fact] public void ModifierPricesApplyPerUnit(){
        var line=new OrderLine(Guid.NewGuid(),Guid.NewGuid(),Guid.NewGuid(),"Pizza","Medium","food",299m,2,null,
            [new(Guid.NewGuid(),"Extras","Cheese",40m),new(Guid.NewGuid(),"Extras","Paneer",60m)]);
        Assert.Equal(798m,line.LineTotal);
        Assert.Equal(1197m,(line with {Quantity=3}).LineTotal);
        Assert.Equal(798m,new OrderDetails(new(Guid.NewGuid(),Guid.NewGuid(),"draft","INR",1),[line]).Subtotal);
    }
}
