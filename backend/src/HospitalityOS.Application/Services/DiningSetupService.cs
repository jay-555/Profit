using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.DTOs.Tenants;

namespace HospitalityOS.Application.Services;

public sealed class DiningSetupService : IDiningSetupService
{
    public const string OutletMissingMessage = "Add an outlet in Settings before adding tables.";
    public const string AreaNameRequiredMessage = "Area name is required.";
    public const string DuplicateAreaMessage = "An area with this name already exists.";
    public const string AreaNotFoundMessage = "Area not found.";
    public const string AreaHasTablesMessage = "Delete the tables in this area, or edit them onto another area, before deleting it.";
    public const string TableLabelRequiredMessage = "Table number is required.";
    public const string DuplicateTableMessage = "A table with this number already exists.";
    public const string TableNotFoundMessage = "Table not found.";
    public const string SeatsMessage = "Seating capacity must be a whole number from 1 to 99.";
    public const string BulkRangeMessage = "Enter a start and end number, with the end at least the start, and at most 100 tables.";

    private readonly IDiningSetupRepository _repository;

    public DiningSetupService(IDiningSetupRepository repository)
    {
        _repository = repository;
    }

    public Task<DiningCommandResult> GetAsync(Guid tenantId, CancellationToken cancellationToken = default) =>
        _repository.GetAsync(tenantId, cancellationToken);

    public async Task<DiningCommandResult> AddAreaAsync(
        Guid tenantId,
        string? name,
        CancellationToken cancellationToken = default)
    {
        var trimmed = name?.Trim() ?? string.Empty;
        if (trimmed.Length == 0 || trimmed.Length > 80)
        {
            return Invalid(AreaNameRequiredMessage);
        }

        var current = await _repository.GetAsync(tenantId, cancellationToken);
        var blocked = Blocked(current);
        if (blocked is not null)
        {
            return blocked;
        }

        if (HasArea(current.Floor!, trimmed))
        {
            return Conflict(DuplicateAreaMessage);
        }

        return await _repository.AddAreaAsync(tenantId, trimmed, cancellationToken);
    }

    public async Task<DiningCommandResult> RenameAreaAsync(
        Guid tenantId,
        Guid areaId,
        string? name,
        CancellationToken cancellationToken = default)
    {
        var trimmed = name?.Trim() ?? string.Empty;
        if (trimmed.Length == 0 || trimmed.Length > 80)
        {
            return Invalid(AreaNameRequiredMessage);
        }

        var current = await _repository.GetAsync(tenantId, cancellationToken);
        var blocked = Blocked(current);
        if (blocked is not null)
        {
            return blocked;
        }

        var area = FindArea(current.Floor!, areaId);
        if (area is null)
        {
            return NotFound(AreaNotFoundMessage);
        }

        if (HasArea(current.Floor!, trimmed, areaId))
        {
            return Conflict(DuplicateAreaMessage);
        }

        return await _repository.RenameAreaAsync(tenantId, areaId, trimmed, cancellationToken);
    }

    public async Task<DiningCommandResult> DeleteAreaAsync(
        Guid tenantId,
        Guid areaId,
        CancellationToken cancellationToken = default)
    {
        var current = await _repository.GetAsync(tenantId, cancellationToken);
        var blocked = Blocked(current);
        if (blocked is not null)
        {
            return blocked;
        }

        var area = FindArea(current.Floor!, areaId);
        if (area is null)
        {
            return NotFound(AreaNotFoundMessage);
        }

        if (area.Tables.Count > 0)
        {
            return new DiningCommandResult(DiningStatus.HasTables, ErrorMessage: AreaHasTablesMessage);
        }

        return await _repository.DeleteAreaAsync(tenantId, areaId, cancellationToken);
    }

    public Task<DiningCommandResult> AddTableAsync(
        Guid tenantId,
        Guid areaId,
        string? label,
        int seats,
        CancellationToken cancellationToken = default) =>
        SaveTableAsync(tenantId, null, areaId, label, seats, cancellationToken);

    public Task<DiningCommandResult> UpdateTableAsync(
        Guid tenantId,
        Guid tableId,
        Guid areaId,
        string? label,
        int seats,
        CancellationToken cancellationToken = default) =>
        SaveTableAsync(tenantId, tableId, areaId, label, seats, cancellationToken);

    public Task<DiningCommandResult> DeleteTableAsync(
        Guid tenantId,
        Guid tableId,
        CancellationToken cancellationToken = default) =>
        _repository.DeleteTableAsync(tenantId, tableId, cancellationToken);

    public async Task<DiningCommandResult> AddTablesAsync(
        Guid tenantId,
        Guid areaId,
        int start,
        int end,
        int seats,
        CancellationToken cancellationToken = default)
    {
        if (seats is < 1 or > 99)
        {
            return Invalid(SeatsMessage);
        }

        if (start < 1 || end < start || end - start + 1 > 100)
        {
            return Invalid(BulkRangeMessage);
        }

        var current = await _repository.GetAsync(tenantId, cancellationToken);
        var blocked = Blocked(current);
        if (blocked is not null)
        {
            return blocked;
        }

        if (FindArea(current.Floor!, areaId) is null)
        {
            return NotFound(AreaNotFoundMessage);
        }

        var labels = Enumerable.Range(start, end - start + 1)
            .Select(number => number.ToString())
            .ToArray();
        if (labels.Any(label => HasTable(current.Floor!, label)))
        {
            return Conflict(DuplicateTableMessage);
        }

        return await _repository.AddTablesAsync(tenantId, areaId, labels, seats, cancellationToken);
    }

    private async Task<DiningCommandResult> SaveTableAsync(
        Guid tenantId,
        Guid? tableId,
        Guid areaId,
        string? label,
        int seats,
        CancellationToken cancellationToken)
    {
        var trimmed = label?.Trim() ?? string.Empty;
        if (trimmed.Length == 0 || trimmed.Length > 40)
        {
            return Invalid(TableLabelRequiredMessage);
        }

        if (seats is < 1 or > 99)
        {
            return Invalid(SeatsMessage);
        }

        var current = await _repository.GetAsync(tenantId, cancellationToken);
        var blocked = Blocked(current);
        if (blocked is not null)
        {
            return blocked;
        }

        if (FindArea(current.Floor!, areaId) is null)
        {
            return NotFound(AreaNotFoundMessage);
        }

        if (tableId is not null && current.Floor!.Areas.SelectMany(area => area.Tables).All(table => table.Id != tableId))
        {
            return NotFound(TableNotFoundMessage);
        }

        if (HasTable(current.Floor!, trimmed, tableId))
        {
            return Conflict(DuplicateTableMessage);
        }

        return tableId is null
            ? await _repository.AddTableAsync(tenantId, areaId, trimmed, seats, cancellationToken)
            : await _repository.UpdateTableAsync(tenantId, tableId.Value, areaId, trimmed, seats, cancellationToken);
    }

    private static DiningCommandResult? Blocked(DiningCommandResult current) => current.Status switch
    {
        DiningStatus.Ok => null,
        DiningStatus.TenantMissing => current,
        DiningStatus.OutletMissing => new DiningCommandResult(DiningStatus.OutletMissing, ErrorMessage: OutletMissingMessage),
        _ => current
    };

    private static DiningAreaDto? FindArea(DiningFloorDto floor, Guid areaId) =>
        floor.Areas.FirstOrDefault(area => area.Id == areaId);

    private static bool HasArea(DiningFloorDto floor, string name, Guid? exceptId = null) =>
        floor.Areas.Any(area => area.Id != exceptId && string.Equals(area.Name, name, StringComparison.OrdinalIgnoreCase));

    private static bool HasTable(DiningFloorDto floor, string label, Guid? exceptId = null) =>
        floor.Areas.SelectMany(area => area.Tables)
            .Any(table => table.Id != exceptId && string.Equals(table.Label, label, StringComparison.OrdinalIgnoreCase));

    private static DiningCommandResult Invalid(string message) =>
        new(DiningStatus.Invalid, ErrorMessage: message);

    private static DiningCommandResult Conflict(string message) =>
        new(DiningStatus.Conflict, ErrorMessage: message);

    private static DiningCommandResult NotFound(string message) =>
        new(DiningStatus.NotFound, ErrorMessage: message);
}
