using HospitalityOS.Application.Abstractions.Tenancy;
using Xunit;
namespace HospitalityOS.Application.Tests;
public sealed class OrderModifierRulesTests
{
    [Fact] public void RequiredOptionalAndMaximum(){
        var required=Guid.NewGuid();var optional=Guid.NewGuid();
        var a=Guid.NewGuid();var b=Guid.NewGuid();var c=Guid.NewGuid();var d=Guid.NewGuid();
        ModifierGroupRule[] groups=[new(required,1,1),new(optional,0,1)];
        ModifierOptionRule[] options=[new(a,required,true),new(b,required,true),new(c,optional,true),new(d,optional,false)];
        bool Valid(params Guid[] ids)=>OrderModifierRules.ValidSelection(ids,groups,options);
        Assert.False(Valid());Assert.True(Valid(a));Assert.True(Valid(a,c));
        Assert.False(Valid(a,b));Assert.False(Valid(a,d));Assert.False(Valid(a,Guid.NewGuid()));Assert.False(Valid(a,a));
    }
    [Fact] public void InvalidIds(){
        Assert.False(OrderModifierRules.ValidIds([Guid.Empty]));
        Assert.False(OrderModifierRules.ValidIds(Enumerable.Range(0,101).Select(_=>Guid.NewGuid()).ToArray()));
        Assert.True(OrderModifierRules.ValidIds([]));
    }
    [Fact] public void OptionalMaximumAndForeignGroup(){
        var g=Guid.NewGuid();var a=Guid.NewGuid();var b=Guid.NewGuid();
        ModifierGroupRule[] groups=[new(g,0,1)];
        Assert.False(OrderModifierRules.ValidSelection([a,b],groups,[new(a,g,true),new(b,g,true)]));
        Assert.False(OrderModifierRules.ValidSelection([a],groups,[new(a,Guid.NewGuid(),true)]));
        Assert.True(OrderModifierRules.ValidSelection([],groups,[]));
    }
}
