using HospitalityOS.Application.Abstractions.Tenancy;
using Xunit;
namespace HospitalityOS.Application.Tests;
public sealed class OrderItemRulesTests
{
    [Theory]
    [InlineData(0,false)]
    [InlineData(1,true)]
    [InlineData(99,true)]
    [InlineData(100,false)]
    public void QuantityBounds(int quantity,bool expected)=>Assert.Equal(expected,OrderItemRules.Valid(quantity,null));
    [Fact] public void NotesBounds(){Assert.True(OrderItemRules.Valid(1,new string('a',500)));Assert.False(OrderItemRules.Valid(1,new string('a',501)));}
    [Fact] public void SnapshotTotals(){
        var line=new OrderLine(Guid.NewGuid(),Guid.NewGuid(),null,"Paneer",null,"food",280m,2,null,new[]{new OrderModifier(Guid.NewGuid(),"Extras","Cheese",50m)});
        Assert.Equal(660m,line.LineTotal);
        Assert.Equal(660m,new OrderDetails(new(Guid.NewGuid(),Guid.NewGuid(),"draft","INR",1),new[]{line}).Subtotal);
    }
}
