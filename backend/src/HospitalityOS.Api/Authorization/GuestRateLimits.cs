using System.Threading.RateLimiting;
using HospitalityOS.Application.Abstractions.Tenancy;

namespace HospitalityOS.Api.Authorization;

/// <summary>
/// Limits for the public QR pages. They count by table code, because every phone in a restaurant
/// usually shares one internet address and must not use up another table's allowance.
/// </summary>
public static class GuestRateLimits
{
    public const string Read = "guest-read";
    public const string Order = "guest-order";

    public static RateLimitPartition<string> PerTable(HttpContext http, int permitsPerMinute) =>
        RateLimitPartition.GetFixedWindowLimiter(PartitionKey(http),
            _ => new FixedWindowRateLimiterOptions { PermitLimit = permitsPerMinute, Window = TimeSpan.FromMinutes(1) });

    public static string PartitionKey(HttpContext http) =>
        http.Request.RouteValues["token"] is string token && TableQrToken.Valid(token) ? token : "invalid";
}
