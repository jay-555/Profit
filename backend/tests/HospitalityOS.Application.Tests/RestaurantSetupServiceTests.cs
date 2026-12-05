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
            TenantId, Input(tradingName: "   "));

        Assert.False(result.Succeeded);
        Assert.Equal(400, result.StatusCode);
        Assert.Equal("Trading name is required.", result.ErrorMessage);
    }

    [Fact]
    public async Task Save_rejects_a_blank_city()
    {
        var result = await new RestaurantSetupService(new FakeSetupRepository()).SaveAsync(
            TenantId, Input(city: "  "));

        Assert.Equal(400, result.StatusCode);
        Assert.Equal("City is required.", result.ErrorMessage);
    }

    [Fact]
    public async Task Save_rejects_a_blank_outlet_name()
    {
        var result = await new RestaurantSetupService(new FakeSetupRepository()).SaveAsync(
            TenantId, Input(outletName: " "));

        Assert.Equal(400, result.StatusCode);
        Assert.Equal("Outlet name is required.", result.ErrorMessage);
    }

    [Fact]
    public async Task Save_stores_setup_when_gst_and_fssai_are_omitted()
    {
        var repository = new FakeSetupRepository();
        var result = await new RestaurantSetupService(repository).SaveAsync(
            TenantId, Input(tradingName: " Amber House ", city: " Jaipur ", phone: "  ", outletName: " Main hall ", gstNumber: "  "));

        Assert.True(result.Succeeded);
        Assert.Equal("Amber House", result.Setup!.TradingName);
        Assert.Equal("Jaipur", result.Setup.City);
        Assert.Null(result.Setup.Phone);
        Assert.Equal("Main hall", result.Setup.OutletName);
        Assert.Null(result.Setup.GstNumber);
        Assert.Null(result.Setup.FssaiNumber);
        Assert.Equal(RestaurantSetupService.DefaultCurrency, result.Setup.Currency);
        Assert.Equal(RestaurantSetupService.DefaultTimezone, result.Setup.Timezone);
        Assert.Equal(RestaurantSetupService.DefaultGstScheme, result.Setup.GstScheme);
        Assert.Equal(RestaurantSetupService.DefaultTaxMode, result.Setup.TaxMode);
        Assert.True(result.Setup.IsComplete);
        Assert.Empty(repository.LastWrite!.Hours);
    }

    [Fact]
    public async Task Save_stores_a_valid_gst_and_fssai_number()
    {
        var result = await new RestaurantSetupService(new FakeSetupRepository()).SaveAsync(
            TenantId,
            Input(phone: "9876543210", gstNumber: "27aabcu9603r1zm", fssaiNumber: "12345678901234"));

        Assert.True(result.Succeeded);
        Assert.Equal("27AABCU9603R1ZM", result.Setup!.GstNumber);
        Assert.Equal("12345678901234", result.Setup.FssaiNumber);
        Assert.Equal("9876543210", result.Setup.Phone);
    }

    [Fact]
    public async Task Save_rejects_a_gst_number_that_is_not_a_gstin()
    {
        var result = await new RestaurantSetupService(new FakeSetupRepository()).SaveAsync(
            TenantId, Input(gstNumber: "GST123"));

        Assert.Equal(400, result.StatusCode);
        Assert.Equal("GST number must be a 15-character GSTIN.", result.ErrorMessage);
    }

    [Fact]
    public async Task Save_rejects_an_fssai_number_that_is_not_14_digits()
    {
        var result = await new RestaurantSetupService(new FakeSetupRepository()).SaveAsync(
            TenantId, Input(fssaiNumber: "12345"));

        Assert.Equal(400, result.StatusCode);
        Assert.Equal("FSSAI number must be 14 digits.", result.ErrorMessage);
    }

    [Fact]
    public async Task Save_rejects_a_pan_that_is_not_ten_characters()
    {
        var result = await new RestaurantSetupService(new FakeSetupRepository()).SaveAsync(
            TenantId, Input(pan: "ABC123"));

        Assert.Equal(400, result.StatusCode);
        Assert.Equal("PAN must be 10 characters, like ABCDE1234F.", result.ErrorMessage);
    }

    [Fact]
    public async Task Save_rejects_an_invoice_prefix_that_is_not_one_to_four_characters()
    {
        var result = await new RestaurantSetupService(new FakeSetupRepository()).SaveAsync(
            TenantId, Input(invoicePrefix: "BLR-1"));

        Assert.Equal(400, result.StatusCode);
        Assert.Equal("Invoice prefix must be 1 to 4 letters or digits.", result.ErrorMessage);
    }

    [Fact]
    public async Task Save_rejects_hours_when_only_one_time_is_set()
    {
        var result = await new RestaurantSetupService(new FakeSetupRepository()).SaveAsync(
            TenantId, Input(openTime: "09:00"));

        Assert.Equal(400, result.StatusCode);
        Assert.Equal("Enter both an opening time and a closing time.", result.ErrorMessage);
    }

    [Fact]
    public async Task Save_stores_the_same_window_for_every_day()
    {
        var repository = new FakeSetupRepository();
        var result = await new RestaurantSetupService(repository).SaveAsync(
            TenantId,
            Input(
                legalName: "Amber House Foods",
                pan: "abcde1234f",
                address: "MI Road",
                gstScheme: "COMPOSITION",
                taxMode: "exclusive",
                invoicePrefix: "blr1",
                openTime: "09:00",
                closeTime: "23:00",
                closures: [new OutletClosureInput("2026-12-25", "Christmas")]));

        Assert.True(result.Succeeded);
        Assert.Equal("ABCDE1234F", result.Setup!.Pan);
        Assert.Equal("composition", result.Setup.GstScheme);
        Assert.Equal("exclusive", result.Setup.TaxMode);
        Assert.Equal("BLR1", result.Setup.InvoicePrefix);
        Assert.Equal("09:00", result.Setup.OpenTime);
        Assert.Equal("23:00", result.Setup.CloseTime);
        Assert.Equal(Enumerable.Range(0, 7), repository.LastWrite!.Hours.Select(hour => hour.DayOfWeek));
        Assert.All(repository.LastWrite.Hours, hour =>
        {
            Assert.Equal("09:00", hour.OpenTime);
            Assert.Equal("23:00", hour.CloseTime);
        });
        Assert.Equal("2026-12-25", result.Setup.Closures[0].ClosedOn);
    }

    [Fact]
    public async Task A_second_save_replaces_hours_and_closures_and_keeps_completion()
    {
        var repository = new FakeSetupRepository();
        var service = new RestaurantSetupService(repository);
        var first = await service.SaveAsync(
            TenantId,
            Input(openTime: "09:00", closeTime: "23:00", closures: [new OutletClosureInput("2026-12-25", null)]));
        var second = await service.SaveAsync(
            TenantId,
            Input(
                city: "Udaipur",
                phone: "141000",
                outletName: "Lake outlet",
                fssaiNumber: "10000000000000",
                closures: [new OutletClosureInput("2026-12-31", null)]));

        Assert.True(second.Succeeded);
        Assert.Equal(first.Setup!.SetupCompletedAt, second.Setup!.SetupCompletedAt);
        Assert.Equal("Udaipur", second.Setup.City);
        Assert.Equal("Lake outlet", second.Setup.OutletName);
        Assert.Equal("10000000000000", second.Setup.FssaiNumber);
        Assert.Null(second.Setup.OpenTime);
        Assert.Empty(repository.LastWrite!.Hours);
        Assert.Equal("2026-12-31", second.Setup.Closures.Single().ClosedOn);
    }

    [Fact]
    public async Task Save_returns_not_found_when_the_restaurant_does_not_exist()
    {
        var result = await new RestaurantSetupService(new FakeSetupRepository { Missing = true }).SaveAsync(
            TenantId, Input());

        Assert.Equal(404, result.StatusCode);
    }

    private static RestaurantSetupInput Input(
        string tradingName = "Amber House",
        string? legalName = null,
        string? pan = null,
        string? currency = null,
        string? timezone = null,
        string city = "Jaipur",
        string? state = null,
        string? pincode = null,
        string? address = null,
        string? phone = null,
        string outletName = "Main hall",
        string? gstNumber = null,
        string? fssaiNumber = null,
        string? gstScheme = null,
        string? taxMode = null,
        string? invoicePrefix = null,
        string? openTime = null,
        string? closeTime = null,
        IReadOnlyList<OutletClosureInput>? closures = null) =>
        new(
            tradingName,
            legalName,
            pan,
            currency,
            timezone,
            city,
            state,
            pincode,
            address,
            phone,
            outletName,
            gstNumber,
            fssaiNumber,
            gstScheme,
            taxMode,
            invoicePrefix,
            openTime,
            closeTime,
            closures);

    private sealed class FakeSetupRepository : IRestaurantSetupRepository
    {
        public bool Missing { get; init; }
        public RestaurantSetupDto? Stored { get; private set; }
        public RestaurantSetupWrite? LastWrite { get; private set; }

        public Task<RestaurantSetupDto?> GetAsync(Guid tenantId, CancellationToken cancellationToken = default) =>
            Task.FromResult(Stored);

        public Task<RestaurantSetupDto?> SaveAsync(
            Guid tenantId,
            RestaurantSetupWrite write,
            CancellationToken cancellationToken = default)
        {
            if (Missing)
            {
                return Task.FromResult<RestaurantSetupDto?>(null);
            }

            LastWrite = write;
            var open = write.Hours.Count == 0 ? null : write.Hours[0].OpenTime;
            var close = write.Hours.Count == 0 ? null : write.Hours[0].CloseTime;
            Stored = new RestaurantSetupDto(
                write.TradingName,
                write.LegalName,
                write.Pan,
                write.Currency,
                write.Timezone,
                write.City,
                write.State,
                write.Pincode,
                write.Address,
                write.Phone,
                write.OutletName,
                write.GstNumber,
                write.FssaiNumber,
                write.GstScheme,
                write.TaxMode,
                write.InvoicePrefix,
                open,
                close,
                write.Closures,
                true,
                Stored?.SetupCompletedAt ?? new DateTimeOffset(2026, 12, 5, 9, 0, 0, TimeSpan.Zero));
            return Task.FromResult<RestaurantSetupDto?>(Stored);
        }
    }
}
