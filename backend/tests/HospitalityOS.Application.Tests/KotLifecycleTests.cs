using HospitalityOS.Application.Abstractions.Tenancy;
using System.Text.Json;
using Xunit;
namespace HospitalityOS.Application.Tests;
public sealed class KotLifecycleTests
{
    [Theory]
    [InlineData("queued","start","preparing")]
    [InlineData("preparing","ready","ready")]
    [InlineData("ready","serve","served")]
    [InlineData("queued","serve",null)]
    [InlineData("queued","ready",null)]
    [InlineData("preparing","start",null)]
    [InlineData("ready","start",null)]
    [InlineData("served","serve",null)]
    [InlineData("served","start",null)]
    [InlineData("unknown","start",null)]
    public void TransitionRules(string status,string action,string? expected)
        => Assert.Equal(expected,KotLifecycle.Next(status,action));

    [Fact]
    public void KitchenDetailJsonIncludesKotNumberPlaceLabelAndSentAt()
    {
        var ticket=new KotTicket(Guid.Parse("00000000-1234-4321-8000-000000000001"),Guid.Parse("00000000-1234-4321-8000-000000000002"),"Grill","queued",1);
        var sent=DateTimeOffset.Parse("2026-12-24T10:15:00Z");
        var detail=new KotDetail(ticket,Guid.Parse("00000000-1234-4321-8000-000000000003"),Guid.Parse("00000000-1234-4321-8000-000000000004"),[],"T4",3,sent);
        var json=JsonSerializer.SerializeToElement(detail,new JsonSerializerOptions(JsonSerializerDefaults.Web));
        Assert.Equal(3,json.GetProperty("kotNumber").GetInt32());
        Assert.Equal("T4",json.GetProperty("placeLabel").GetString());
        Assert.Equal(sent,json.GetProperty("sentAt").GetDateTimeOffset());
        Assert.Equal(ticket.Id,json.GetProperty("ticket").GetProperty("id").GetGuid());
        Assert.True(json.TryGetProperty("orderId",out _));
        Assert.True(json.TryGetProperty("sessionId",out _));
    }
}
