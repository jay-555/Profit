using Microsoft.Extensions.Configuration;
namespace HospitalityOS.Api.Realtime;
public static class OrderRealtimeContract
{
    public const string EventName="OrdersChanged";
    public static bool Enabled(IConfiguration configuration) =>
        string.Equals(configuration["Orders:Enabled"],"true",StringComparison.OrdinalIgnoreCase)
        && string.Equals(configuration["Realtime:OrdersEnabled"],"true",StringComparison.OrdinalIgnoreCase);
}
