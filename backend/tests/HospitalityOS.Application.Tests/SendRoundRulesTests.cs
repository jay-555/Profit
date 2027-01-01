using HospitalityOS.Application.Abstractions.Tenancy;
using Xunit;

public sealed class SendRoundRulesTests
{
    private static SendRoundLine Line(Guid? id=null,int quantity=1,string? notes=null,Guid[]? options=null,Guid? menu=null,Guid? variant=null)
        => new(id??Guid.NewGuid(),menu??Guid.NewGuid(),variant,options??[],quantity,notes);
    private static SendRoundRequest Request(params SendRoundLine[] lines) => new(Guid.NewGuid(),lines,null,false);

    [Fact]
    public void Problem_Accepts_A_Normal_Round() => Assert.Null(SendRoundRules.Problem(Request(Line(),Line(quantity:99,notes:new string('x',500)))));

    [Fact]
    public void Problem_Rejects_Missing_Round_Id_Or_Request()
    {
        Assert.NotNull(SendRoundRules.Problem(null));
        Assert.NotNull(SendRoundRules.Problem(Request(Line()) with {RoundId=Guid.Empty}));
    }

    [Fact]
    public void Problem_Rejects_Empty_And_Oversized_Rounds()
    {
        Assert.NotNull(SendRoundRules.Problem(Request()));
        Assert.NotNull(SendRoundRules.Problem(Request(Enumerable.Range(0,SendRoundRules.MaxLines+1).Select(_=>Line()).ToArray())));
        Assert.Null(SendRoundRules.Problem(Request(Enumerable.Range(0,SendRoundRules.MaxLines).Select(_=>Line()).ToArray())));
    }

    [Theory]
    [InlineData(0)]
    [InlineData(100)]
    [InlineData(-1)]
    public void Problem_Rejects_Quantity_Outside_One_To_Ninety_Nine(int quantity) => Assert.NotNull(SendRoundRules.Problem(Request(Line(quantity:quantity))));

    [Fact]
    public void Problem_Rejects_Long_Notes_Empty_Ids_And_Repeated_Line_Ids()
    {
        Assert.NotNull(SendRoundRules.Problem(Request(Line(notes:new string('x',501)))));
        Assert.NotNull(SendRoundRules.Problem(Request(Line(id:Guid.Empty))));
        Assert.NotNull(SendRoundRules.Problem(Request(Line(menu:Guid.Empty))));
        Assert.NotNull(SendRoundRules.Problem(Request(Line(variant:Guid.Empty))));
        var same=Guid.NewGuid();
        Assert.NotNull(SendRoundRules.Problem(Request(Line(id:same),Line(id:same))));
        var option=Guid.NewGuid();
        Assert.NotNull(SendRoundRules.Problem(Request(Line(options:[option,option]))));
    }

    [Theory]
    [InlineData(-1)]
    [InlineData(10.005)]
    public void Problem_Rejects_Bad_Expected_Subtotal(double value) => Assert.NotNull(SendRoundRules.Problem(Request(Line()) with {ExpectedSubtotal=(decimal)value}));

    [Fact]
    public void Fingerprint_Ignores_Order_Of_Lines_And_Add_Ons_But_Not_Content()
    {
        var a=Guid.NewGuid();var b=Guid.NewGuid();
        var one=Line(quantity:2,options:[a,b]);var two=Line(notes:"No ice");
        Assert.Equal(SendRoundRules.Fingerprint([one,two]),SendRoundRules.Fingerprint([two,one with {ModifierOptionIds=[b,a]}]));
        Assert.NotEqual(SendRoundRules.Fingerprint([one]),SendRoundRules.Fingerprint([one with {Quantity=3}]));
        Assert.NotEqual(SendRoundRules.Fingerprint([two]),SendRoundRules.Fingerprint([two with {Notes="Ice"}]));
    }

    [Fact]
    public void PrintOperationId_Is_Stable_Per_Round_And_Station()
    {
        var round=Guid.NewGuid();var station=Guid.NewGuid();
        Assert.Equal(SendRoundRules.PrintOperationId(round,station),SendRoundRules.PrintOperationId(round,station));
        Assert.NotEqual(SendRoundRules.PrintOperationId(round,station),SendRoundRules.PrintOperationId(round,Guid.NewGuid()));
        Assert.NotEqual(SendRoundRules.PrintOperationId(round,station),SendRoundRules.PrintOperationId(Guid.NewGuid(),station));
    }

    [Fact]
    public void KitchenStatus_Is_Not_Sent_Until_A_Ticket_Exists()
    {
        Assert.Equal("not_sent",SendRoundRules.KitchenStatus(null));
        Assert.Equal("preparing",SendRoundRules.KitchenStatus("preparing"));
    }

    [Fact]
    public void TypedPriceIsKeptOnlyOnOpenPriceDishesAndMustBeAboveZero()
    {
        var open=Guid.NewGuid();var normal=Guid.NewGuid();IReadOnlySet<Guid> dishes=new HashSet<Guid>{open};
        bool Apply(decimal? price,out IReadOnlyList<SendRoundLine> lines)=>
            SendRoundRules.TryApplyOpenPrices([Line(menu:open) with {UnitPrice=price},Line(menu:normal) with {UnitPrice=1m}],dishes,out lines);
        Assert.True(Apply(450.50m,out var priced));
        Assert.Equal(450.50m,priced[0].UnitPrice);
        Assert.Null(priced[1].UnitPrice);
        foreach(var bad in new decimal?[]{null,0m,-5m,1.234m,10000000m}) Assert.False(Apply(bad,out _));
        // A bad price on an ordinary dish is ignored, not refused.
        Assert.True(SendRoundRules.TryApplyOpenPrices([Line(menu:normal) with {UnitPrice=-1m}],dishes,out _));
    }

    [Fact]
    public void OpenItemNeedsANamePriceAndStationAndKeepsItsTypedPrice()
    {
        var station=Guid.NewGuid();
        SendRoundLine Open(string? name="Chef special",decimal? price=180m,Guid? at=null)=>
            new(Guid.NewGuid(),Guid.Empty,null,[],1,null,price,name,at??station);
        Assert.Null(SendRoundRules.Problem(Request(Open())));
        Assert.NotNull(SendRoundRules.Problem(Request(Open(name:" "))));
        Assert.NotNull(SendRoundRules.Problem(Request(Open(price:0m))));
        Assert.NotNull(SendRoundRules.Problem(Request(Open() with {StationId=null})));
        Assert.NotNull(SendRoundRules.Problem(Request(Open() with {MenuItemId=Guid.NewGuid()})));
        Assert.True(SendRoundRules.TryApplyOpenPrices([Open()],new HashSet<Guid>(),out var priced));
        Assert.Equal(180m,priced[0].UnitPrice);
        Assert.NotEqual(SendRoundRules.Fingerprint([Open()]),SendRoundRules.Fingerprint([Open(name:"Other")]));
    }
}
