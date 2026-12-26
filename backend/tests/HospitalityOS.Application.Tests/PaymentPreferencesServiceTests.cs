using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Services;
using Xunit;

namespace HospitalityOS.Application.Tests;

public class PaymentPreferencesServiceTests
{
    [Fact]
    public async Task Rejects_all_disabled_without_writing()
    {
        var repository = new FakeRepository();
        var service = new PaymentPreferencesService(repository);
        await Assert.ThrowsAsync<ArgumentException>(async () => await service.SaveAsync(Guid.NewGuid(), new(false, false, false, false)));
        Assert.Empty(repository.Values);
    }

    [Fact]
    public async Task Saves_and_reads_only_the_requested_tenant()
    {
        var repository = new FakeRepository();
        var service = new PaymentPreferencesService(repository);
        var first = Guid.NewGuid();
        var second = Guid.NewGuid();
        var cash = new PaymentPreferences(true, false, false, false);
        var upi = new PaymentPreferences(false, true, false, false);
        await service.SaveAsync(first, cash);
        await service.SaveAsync(second, upi);
        Assert.Equal(cash, await service.GetAsync(first));
        Assert.Equal(upi, await service.GetAsync(second));
    }

    private sealed class FakeRepository : IPaymentPreferencesRepository
    {
        public Dictionary<Guid, PaymentPreferences> Values { get; } = new();
        public Task<PaymentPreferences?> GetAsync(Guid tenantId, CancellationToken cancellationToken)
            => Task.FromResult(Values.GetValueOrDefault(tenantId));
        public Task<PaymentPreferences?> SaveAsync(Guid tenantId, PaymentPreferences preferences, CancellationToken cancellationToken)
        {
            Values[tenantId] = preferences;
            return Task.FromResult<PaymentPreferences?>(preferences);
        }
    }
}
