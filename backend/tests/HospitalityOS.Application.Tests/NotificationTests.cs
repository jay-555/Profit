using HospitalityOS.Api.Realtime;
using HospitalityOS.Api.Services;
using HospitalityOS.Application.Abstractions.Notifications;
using HospitalityOS.Domain.Constants;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Xunit;

public sealed class NotificationTests
{
    [Fact]
    public void EveryKindBelongsToAGroupAndNeedsAnActivePermission()
    {
        Assert.Equal(NotificationCatalogue.All.Count, NotificationCatalogue.All.Select(kind => kind.Kind).Distinct().Count());
        Assert.All(NotificationCatalogue.All, kind =>
        {
            Assert.Contains(kind.Group, NotificationCatalogue.Groups);
            Assert.NotEmpty(kind.Requires);
            Assert.All(kind.Requires, permission => Assert.Contains(permission, Permissions.All));
        });
        Assert.Empty(NotificationCatalogue.For([]));
        Assert.Equal(["stock.out", "stock.low"], NotificationCatalogue.For([Permissions.InventoryRead]).Select(kind => kind.Kind));
    }

    [Fact]
    public void ScreensAreToldOnlyWhenSomethingIsNewOrDealtWith()
    {
        var configuration = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["Realtime:LiveTablesEnabled"] = "true" }).Build();
        var queue = new LiveTableNotificationQueue();
        var worker = new NotificationWorker(null!, new LiveTableSubscriptions(), queue, configuration, NullLogger<NotificationWorker>.Instance);
        Guid tenant = Guid.NewGuid(), outlet = Guid.NewGuid();
        int Signals(long latest, DateTimeOffset? resolved)
        {
            worker.Publish([new(tenant, outlet, latest, resolved)]);
            var count = 0;
            while (queue.Reader.TryRead(out var sent))
            {
                Assert.Equal(("NotificationsChanged", outlet), (sent.EventName, sent.Outlet));
                count++;
            }
            return count;
        }
        var now = DateTimeOffset.UtcNow;
        Assert.Equal(1, Signals(1, null));
        Assert.Equal(0, Signals(1, null));
        Assert.Equal(1, Signals(2, null));
        Assert.Equal(1, Signals(2, now));
        Assert.Equal(0, Signals(2, now));
        Assert.Null(LiveTableNotificationSender.PermissionFor("NotificationsChanged"));
    }
}
