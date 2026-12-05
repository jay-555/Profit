using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.DTOs.Tenants;
using HospitalityOS.Application.Services;
using Xunit;

namespace HospitalityOS.Application.Tests;

public class DiningSetupServiceTests
{
    private static readonly Guid TenantId = Guid.Parse("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb");

    [Fact]
    public async Task AddArea_rejects_a_blank_name()
    {
        var result = await new DiningSetupService(new FakeDiningRepository()).AddAreaAsync(TenantId, "  ");

        Assert.Equal(DiningStatus.Invalid, result.Status);
        Assert.Equal(DiningSetupService.AreaNameRequiredMessage, result.ErrorMessage);
    }

    [Fact]
    public async Task AddArea_rejects_a_duplicate_name()
    {
        var repository = new FakeDiningRepository();
        var service = new DiningSetupService(repository);
        await service.AddAreaAsync(TenantId, "Ground Floor");

        var result = await service.AddAreaAsync(TenantId, " ground floor ");

        Assert.Equal(DiningStatus.Conflict, result.Status);
        Assert.Equal(DiningSetupService.DuplicateAreaMessage, result.ErrorMessage);
        Assert.Single(repository.Floor.Areas);
    }

    [Fact]
    public async Task DeleteArea_is_blocked_while_it_has_tables()
    {
        var repository = new FakeDiningRepository();
        var service = new DiningSetupService(repository);
        await service.AddAreaAsync(TenantId, "Rooftop");
        var areaId = repository.Floor.Areas[0].Id;
        await service.AddTableAsync(TenantId, areaId, "7", 4);

        var result = await service.DeleteAreaAsync(TenantId, areaId);

        Assert.Equal(DiningStatus.HasTables, result.Status);
        Assert.Equal(DiningSetupService.AreaHasTablesMessage, result.ErrorMessage);
        Assert.Single(repository.Floor.Areas);
    }

    [Fact]
    public async Task AddTable_rejects_a_label_already_used_in_another_area()
    {
        var repository = new FakeDiningRepository();
        var service = new DiningSetupService(repository);
        await service.AddAreaAsync(TenantId, "Ground Floor");
        await service.AddAreaAsync(TenantId, "Family Area");
        var first = repository.Floor.Areas[0].Id;
        var second = repository.Floor.Areas[1].Id;
        await service.AddTableAsync(TenantId, first, "1", 4);

        var result = await service.AddTableAsync(TenantId, second, " 1 ", 6);

        Assert.Equal(DiningStatus.Conflict, result.Status);
        Assert.Equal(DiningSetupService.DuplicateTableMessage, result.ErrorMessage);
    }

    [Fact]
    public async Task AddTable_rejects_a_seat_count_outside_1_to_99()
    {
        var repository = new FakeDiningRepository();
        var service = new DiningSetupService(repository);
        await service.AddAreaAsync(TenantId, "Ground Floor");
        var areaId = repository.Floor.Areas[0].Id;

        var result = await service.AddTableAsync(TenantId, areaId, "1", 0);

        Assert.Equal(DiningStatus.Invalid, result.Status);
        Assert.Equal(DiningSetupService.SeatsMessage, result.ErrorMessage);
    }

    [Fact]
    public async Task Bulk_add_rejects_a_range_that_includes_an_existing_table()
    {
        var repository = new FakeDiningRepository();
        var service = new DiningSetupService(repository);
        await service.AddAreaAsync(TenantId, "Ground Floor");
        var areaId = repository.Floor.Areas[0].Id;
        await service.AddTableAsync(TenantId, areaId, "5", 4);

        var result = await service.AddTablesAsync(TenantId, areaId, 1, 12, 4);

        Assert.Equal(DiningStatus.Conflict, result.Status);
        Assert.Single(repository.Floor.Areas[0].Tables);
    }

    [Fact]
    public async Task Bulk_add_stores_every_table_in_the_range()
    {
        var repository = new FakeDiningRepository();
        var service = new DiningSetupService(repository);
        await service.AddAreaAsync(TenantId, "Ground Floor");
        var areaId = repository.Floor.Areas[0].Id;

        var result = await service.AddTablesAsync(TenantId, areaId, 1, 12, 4);

        Assert.Equal(DiningStatus.Ok, result.Status);
        Assert.Equal(12, result.Floor!.Areas[0].Tables.Count);
        Assert.Equal(48, result.Floor.Areas[0].Tables.Sum(table => table.Seats));
        Assert.Equal("1", result.Floor.Areas[0].Tables[0].Label);
        Assert.Equal("12", result.Floor.Areas[0].Tables[11].Label);
    }

    [Fact]
    public async Task AddArea_reports_when_the_restaurant_has_no_outlet()
    {
        var result = await new DiningSetupService(new FakeDiningRepository { OutletMissing = true })
            .AddAreaAsync(TenantId, "Ground Floor");

        Assert.Equal(DiningStatus.OutletMissing, result.Status);
        Assert.Equal(DiningSetupService.OutletMissingMessage, result.ErrorMessage);
    }

    private sealed class FakeDiningRepository : IDiningSetupRepository
    {
        public bool OutletMissing { get; init; }
        public DiningFloorDto Floor { get; private set; } = new([]);

        public Task<DiningCommandResult> GetAsync(Guid tenantId, CancellationToken cancellationToken = default) =>
            Task.FromResult(Snapshot());

        public Task<DiningCommandResult> AddAreaAsync(Guid tenantId, string name, CancellationToken cancellationToken = default)
        {
            Floor = new DiningFloorDto(
            [
                ..Floor.Areas,
                new DiningAreaDto(Guid.NewGuid(), name, [])
            ]);
            return Task.FromResult(Snapshot());
        }

        public Task<DiningCommandResult> RenameAreaAsync(Guid tenantId, Guid areaId, string name, CancellationToken cancellationToken = default)
        {
            Floor = new DiningFloorDto(Floor.Areas.Select(area =>
                area.Id == areaId ? area with { Name = name } : area).ToArray());
            return Task.FromResult(Snapshot());
        }

        public Task<DiningCommandResult> DeleteAreaAsync(Guid tenantId, Guid areaId, CancellationToken cancellationToken = default)
        {
            Floor = new DiningFloorDto(Floor.Areas.Where(area => area.Id != areaId).ToArray());
            return Task.FromResult(Snapshot());
        }

        public Task<DiningCommandResult> AddTableAsync(
            Guid tenantId,
            Guid areaId,
            string label,
            int seats,
            CancellationToken cancellationToken = default) =>
            AddTablesAsync(tenantId, areaId, [label], seats, cancellationToken);

        public Task<DiningCommandResult> UpdateTableAsync(
            Guid tenantId,
            Guid tableId,
            Guid areaId,
            string label,
            int seats,
            CancellationToken cancellationToken = default)
        {
            Floor = new DiningFloorDto(Floor.Areas.Select(area =>
            {
                var remaining = area.Tables.Where(table => table.Id != tableId).ToArray();
                if (area.Id != areaId)
                {
                    return area with { Tables = remaining };
                }

                var moved = Floor.Areas.SelectMany(item => item.Tables).First(table => table.Id == tableId);
                return area with { Tables = [..remaining, moved with { Label = label, Seats = seats }] };
            }).ToArray());
            return Task.FromResult(Snapshot());
        }

        public Task<DiningCommandResult> DeleteTableAsync(Guid tenantId, Guid tableId, CancellationToken cancellationToken = default)
        {
            Floor = new DiningFloorDto(Floor.Areas.Select(area =>
                area with { Tables = area.Tables.Where(table => table.Id != tableId).ToArray() }).ToArray());
            return Task.FromResult(Snapshot());
        }

        public Task<DiningCommandResult> AddTablesAsync(
            Guid tenantId,
            Guid areaId,
            IReadOnlyList<string> labels,
            int seats,
            CancellationToken cancellationToken = default)
        {
            Floor = new DiningFloorDto(Floor.Areas.Select(area =>
            {
                if (area.Id != areaId)
                {
                    return area;
                }

                var added = labels.Select(label => new DiningTableDto(Guid.NewGuid(), label, seats));
                return area with { Tables = [..area.Tables, ..added] };
            }).ToArray());
            return Task.FromResult(Snapshot());
        }

        private DiningCommandResult Snapshot() =>
            OutletMissing
                ? new DiningCommandResult(DiningStatus.OutletMissing, new DiningFloorDto([]))
                : new DiningCommandResult(DiningStatus.Ok, Floor);
    }
}
