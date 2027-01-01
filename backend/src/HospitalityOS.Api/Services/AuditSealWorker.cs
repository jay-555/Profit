using HospitalityOS.Application.Abstractions.Audit;

namespace HospitalityOS.Api.Services;

/// <summary>Seals new activity log entries each minute, and saves the day's seals outside the database when that is set up.</summary>
public sealed class AuditSealWorker(IServiceScopeFactory scopes, ILogger<AuditSealWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(1));
        var nextCopy = DateTime.MinValue;
        while (await timer.WaitForNextTickAsync(ct))
        {
            using var scope = scopes.CreateScope();
            var seals = scope.ServiceProvider.GetRequiredService<IAuditSeals>();
            try
            {
                await seals.SealAsync(ct);
            }
            catch (Exception error) when (!ct.IsCancellationRequested)
            {
                logger.LogWarning(error, "The activity log could not be sealed. It is tried again in a minute.");
                continue;
            }
            if (DateTime.UtcNow < nextCopy) continue;
            nextCopy = DateTime.UtcNow.AddHours(1);
            try
            {
                await seals.CopyTodayAsync(ct);
            }
            catch (Exception error) when (!ct.IsCancellationRequested)
            {
                logger.LogWarning(error, "The activity log's seals could not be copied. It is tried again in an hour.");
            }
        }
    }
}
