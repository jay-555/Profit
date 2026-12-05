using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.DTOs.Tenants;
using HospitalityOS.Application.Services;
using Xunit;

namespace HospitalityOS.Application.Tests;

public class RestaurantSetupServiceTests
{
    private static readonly Guid TenantId = Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");

    [Fact]
    public async Task Save_rejects_a_blank_trading_name()
    {
        var result = await new RestaurantSetupService(new FakeSetupRepository()).SaveAsync(
            TenantId, "   ", "Jaipur", null, "Main hall", null, null);

        Assert.False(result.Succeeded);
        Assert.Equal(400, result.StatusCode);
        Assert.Equal("Trading name is required.", result.ErrorMessage);
    }

    [Fact]
    public async Task Save_rejects_a_blank_city()
    {
        var result = await new RestaurantSetupService(new FakeSetupRepository()).SaveAsync(
            TenantId, "Amber House", "  ", null, "Main hall", null, null);

        Assert.Equal(400, result.StatusCode);
        Assert.Equal("City is required.", result.ErrorMessage);
    }

    [Fact]
    public async Task Save_rejects_a_blank_outlet_name()
    {
        var result = await new RestaurantSetupService(new FakeSetupRepository()).SaveAsync(
            TenantId, "Amber House", "Jaipur", null, " ", null, null);

        Assert.Equal(400, result.StatusCode);
        Assert.Equal("Outlet name is required.", result.ErrorMessage);
    }

    [Fact]
    public async Task Save_stores_setup_when_gst_and_fssai_are_omitted()
    {
        var repository = new FakeSetupRepository();
        var result = await new RestaurantSetupService(repository).SaveAsync(
            TenantId, " Amber House ", " Jaipur ", "  ", " Main hall ", "  ", null);

        Assert.True(result.Succeeded);
        Assert.Equal("Amber House", result.Setup!.TradingName);
        Assert.Equal("Jaipur", result.Setup.City);
        Assert.Null(result.Setup.Phone);
        Assert.Equal("Main hall", result.Setup.OutletName);
        Assert.Null(result.Setup.GstNumber);
        Assert.Null(result.Setup.FssaiNumber);
        Assert.True(result.Setup.IsComplete);
    }

    [Fact]
    public async Task Save_stores_a_valid_gst_and_fssai_number()
    {
        var result = await new RestaurantSetupService(new FakeSetupRepository()).SaveAsync(
            TenantId,
            "Amber House",
            "Jaipur",
            "9876543210",
            "Main hall",
            "27aabcu9603r1zm",
            "12345678901234");

        Assert.True(result.Succeeded);
        Assert.Equal("27AABCU9603R1ZM", result.Setup!.GstNumber);
        Assert.Equal("12345678901234", result.Setup.FssaiNumber);
        Assert.Equal("9876543210", result.Setup.Phone);
    }

    [Fact]
    public async Task Save_rejects_a_gst_number_that_is_not_a_gstin()
    {
        var result = await new RestaurantSetupService(new FakeSetupRepository()).SaveAsync(
            TenantId, "Amber House", "Jaipur", null, "Main hall", "GST123", null);

        Assert.Equal(400, result.StatusCode);
        Assert.Equal("GST number must be a 15-character GSTIN.", result.ErrorMessage);
    }

    [Fact]
    public async Task Save_rejects_an_fssai_number_that_is_not_14_digits()
    {
        var result = await new RestaurantSetupService(new FakeSetupRepository()).SaveAsync(
            TenantId, "Amber House", "Jaipur", null, "Main hall", null, "12345");

        Assert.Equal(400, result.StatusCode);
        Assert.Equal("FSSAI number must be 14 digits.", result.ErrorMessage);
    }

    [Fact]
    public async Task A_second_save_updates_the_same_restaurant_and_keeps_completion()
    {
        var repository = new FakeSetupRepository();
        var service = new RestaurantSetupService(repository);
        var first = await service.SaveAsync(
            TenantId, "Amber House", "Jaipur", null, "Main hall", null, null);
        var second = await service.SaveAsync(
            TenantId, "Amber House", "Udaipur", "141000", "Lake outlet", null, "10000000000000");

        Assert.True(second.Succeeded);
        Assert.Equal(first.Setup!.SetupCompletedAt, second.Setup!.SetupCompletedAt);
        Assert.Equal("Udaipur", second.Setup.City);
        Assert.Equal("Lake outlet", second.Setup.OutletName);
        Assert.Equal("10000000000000", second.Setup.FssaiNumber);
    }

    [Fact]
    public async Task Save_returns_not_found_when_the_restaurant_does_not_exist()
    {
        var result = await new RestaurantSetupService(new FakeSetupRepository { Missing = true }).SaveAsync(
            TenantId, "Amber House", "Jaipur", null, "Main hall", null, null);

        Assert.Equal(404, result.StatusCode);
    }

    private sealed class FakeSetupRepository : IRestaurantSetupRepository
    {
        public bool Missing { get; init; }
        public RestaurantSetupDto? Stored { get; private set; }

        public Task<RestaurantSetupDto?> GetAsync(Guid tenantId, CancellationToken cancellationToken = default) =>
            Task.FromResult(Stored);

        public Task<RestaurantSetupDto?> SaveAsync(
            Guid tenantId,
            string tradingName,
            string city,
            string? phone,
            string outletName,
            string? gstNumber,
            string? fssaiNumber,
            CancellationToken cancellationToken = default)
        {
            if (Missing)
            {
                return Task.FromResult<RestaurantSetupDto?>(null);
            }

            Stored = new RestaurantSetupDto(
                tradingName,
                city,
                phone,
                outletName,
                gstNumber,
                fssaiNumber,
                true,
                Stored?.SetupCompletedAt ?? new DateTimeOffset(2026, 12, 5, 9, 0, 0, TimeSpan.Zero));
            return Task.FromResult<RestaurantSetupDto?>(Stored);
        }
    }
}
