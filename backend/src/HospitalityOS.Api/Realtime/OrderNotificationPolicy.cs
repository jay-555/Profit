namespace HospitalityOS.Api.Realtime;
public enum OrderNotificationMutation { None, Create, Update }
public static class OrderNotificationPolicy
{
    public static bool ShouldPublish(OrderNotificationMutation mutation,int status) =>
        (mutation==OrderNotificationMutation.Create && status==201) ||
        (mutation==OrderNotificationMutation.Update && status==200);
}
