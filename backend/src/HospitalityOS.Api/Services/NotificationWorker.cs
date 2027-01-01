using HospitalityOS.Api.Realtime;
using HospitalityOS.Application.Abstractions.Notifications;
using Npgsql;

namespace HospitalityOS.Api.Services;

/// <summary>
/// Looks for new or dealt-with alerts each second and tells the open screens of that outlet to look again, and every half
/// minute raises reminders for work nobody has picked up. The database records the alerts, so this also sees changes made
/// by the guest ordering page, another copy of the app or a background job.
/// </summary>
public sealed class NotificationWorker(IServiceScopeFactory scopes, LiveTableSubscriptions subscriptions, LiveTableNotificationQueue queue,
    IConfiguration configuration, ILogger<NotificationWorker> logger) : BackgroundService
{
    public const string EventName = "NotificationsChanged";
    private readonly Dictionary<(Guid Tenant, Guid Outlet), NotificationChange> seen = new();

    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(1));
        var nextSweep = DateTime.UtcNow.AddSeconds(30);
        var pausedUntil = DateTime.MinValue;
        try
        {
            while (await timer.WaitForNextTickAsync(ct))
            {
                if (DateTime.UtcNow < pausedUntil) continue;
                try
                {
                    using var scope = scopes.CreateScope();
                    var notifications = scope.ServiceProvider.GetRequiredService<INotificationRepository>();
                    if (DateTime.UtcNow >= nextSweep)
                    {
                        nextSweep = DateTime.UtcNow.AddSeconds(30);
                        await notifications.RaiseOverdueAsync(Minutes("GuestOrderMinutes", 3), Minutes("KitchenMinutes", 20),
                            Minutes("ServeMinutes", 5), ct);
                    }
                    if (subscriptions.Any) Publish(await notifications.RecentChangesAsync(ct));
                }
                catch (PostgresException e) when (e.SqlState is PostgresErrorCodes.UndefinedTable or PostgresErrorCodes.UndefinedFunction
                    or PostgresErrorCodes.InvalidSchemaName)
                {
                    // The database update is not in yet. The app keeps its older alerts meanwhile.
                    pausedUntil = DateTime.UtcNow.AddMinutes(5);
                }
                catch (Exception e) when (!ct.IsCancellationRequested)
                {
                    logger.LogWarning("Notification check failed ({FailureType}). It is tried again shortly.", e.GetType().Name);
                    pausedUntil = DateTime.UtcNow.AddSeconds(30);
                }
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { }
    }

    public void Publish(IReadOnlyList<NotificationChange> changes)
    {
        foreach (var change in changes)
        {
            var key = (change.Tenant, change.Outlet);
            if (seen.TryGetValue(key, out var last) && change.LatestId <= last.LatestId &&
                !(change.LatestResolved > (last.LatestResolved ?? DateTimeOffset.MinValue))) continue;
            seen[key] = change;
            if (LiveTableNotificationSender.Enabled(configuration, EventName))
                queue.TryEnqueue(new(change.Tenant, change.Outlet, EventName));
        }
    }

    private TimeSpan Minutes(string key, int fallback) =>
        TimeSpan.FromMinutes(Math.Max(1, configuration.GetValue("Notifications:" + key, fallback)));
}
