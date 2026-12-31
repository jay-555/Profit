using HospitalityOS.Application.Abstractions.Menu;

namespace HospitalityOS.Api.Services;

/// <summary>Puts dishes that were sold out for an hour or until tomorrow back in stock, checking each minute.</summary>
public sealed class StockReturnWorker(IServiceScopeFactory scopes, ILogger<StockReturnWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(1));
        while (await timer.WaitForNextTickAsync(ct))
        {
            using var scope = scopes.CreateScope();
            try
            {
                await scope.ServiceProvider.GetRequiredService<IStockReturns>().ReturnDueAsync(ct);
            }
            catch (Exception error) when (!ct.IsCancellationRequested)
            {
                logger.LogWarning(error, "Sold out dishes could not be put back in stock. It is tried again in a minute.");
            }
        }
    }
}
