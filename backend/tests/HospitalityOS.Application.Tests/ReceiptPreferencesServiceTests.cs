using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Services;
using Xunit;

namespace HospitalityOS.Application.Tests;
public class ReceiptPreferencesServiceTests
{
    [Fact]
    public async Task Saves_trimmed_preferences_for_requested_tenant()
    {
        var repo = new FakeRepository();
        var service = new ReceiptPreferencesService(repo);
        var id = Guid.NewGuid();
        await service.SaveAsync(id, new(58, " Thanks ", false, ShowGstin: false, ShowAddress: true), default);
        Assert.Equal(new ReceiptPreferences(58, "Thanks", false, ShowGstin: false, ShowAddress: true), await service.GetAsync(id, default));
        Assert.Null(await service.GetAsync(Guid.NewGuid(), default));
    }
    [Fact]
    public async Task Rejects_invalid_width_and_footer()
    {
        var service = new ReceiptPreferencesService(new FakeRepository());
        await Assert.ThrowsAsync<ArgumentException>(async () => { await service.SaveAsync(Guid.NewGuid(), new(60, "", true), default); });
        await Assert.ThrowsAsync<ArgumentException>(async () => { await service.SaveAsync(Guid.NewGuid(), new(80, new string('x', 201), true), default); });
    }
    private sealed class FakeRepository : IReceiptPreferencesRepository
    {
        private readonly Dictionary<Guid, ReceiptPreferences> values = new();
        public Task<ReceiptPreferences?> GetAsync(Guid id, CancellationToken ct) => Task.FromResult(values.GetValueOrDefault(id));
        public Task<ReceiptPreferences?> SaveAsync(Guid id, ReceiptPreferences value, CancellationToken ct) { values[id] = value; return Task.FromResult<ReceiptPreferences?>(value); }
    }
}
