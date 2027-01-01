using HospitalityOS.Api.Realtime;
using Xunit;
public sealed class OrderNotificationPolicyTests
{
    [Fact]
    public void NoUnexpectedStatusPublishes()
    {
        foreach(var mutation in Enum.GetValues<OrderNotificationMutation>())
        foreach(var status in Enumerable.Range(100,500))
        {
            var expected=(mutation==OrderNotificationMutation.Create && status==201)
                || (mutation==OrderNotificationMutation.Update && status==200);
            Assert.Equal(expected,OrderNotificationPolicy.ShouldPublish(mutation,status));
        }
    }

    [Theory]
    [InlineData(OrderNotificationMutation.None,200,false)]
    [InlineData(OrderNotificationMutation.None,201,false)]
    [InlineData(OrderNotificationMutation.Create,201,true)]
    [InlineData(OrderNotificationMutation.Create,200,false)]
    [InlineData(OrderNotificationMutation.Update,200,true)]
    [InlineData(OrderNotificationMutation.Update,201,false)]
    [InlineData(OrderNotificationMutation.Update,400,false)]
    [InlineData(OrderNotificationMutation.Update,403,false)]
    [InlineData(OrderNotificationMutation.Update,404,false)]
    [InlineData(OrderNotificationMutation.Update,409,false)]
    [InlineData(OrderNotificationMutation.Update,503,false)]
    [InlineData(OrderNotificationMutation.Create,409,false)]
    public void OnlyCommittedMutationsPublish(OrderNotificationMutation mutation,int status,bool expected)
        => Assert.Equal(expected,OrderNotificationPolicy.ShouldPublish(mutation,status));
}
