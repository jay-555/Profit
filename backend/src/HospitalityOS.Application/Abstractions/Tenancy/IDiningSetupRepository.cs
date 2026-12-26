using HospitalityOS.Application.DTOs.Tenants;

namespace HospitalityOS.Application.Abstractions.Tenancy;

public interface IDiningSetupRepository
{
    Task<DiningCommandResult> GetAsync(Guid tenantId, CancellationToken cancellationToken = default);

    Task<DiningCommandResult> AddAreaAsync(Guid tenantId, string name, CancellationToken cancellationToken = default);

    Task<DiningCommandResult> RenameAreaAsync(Guid tenantId, Guid areaId, string name, CancellationToken cancellationToken = default);

    Task<DiningCommandResult> DeleteAreaAsync(Guid tenantId, Guid areaId, CancellationToken cancellationToken = default);

    Task<DiningCommandResult> AddTableAsync(
        Guid tenantId,
        Guid areaId,
        string label,
        int seats,
        CancellationToken cancellationToken = default);

    Task<DiningCommandResult> UpdateTableAsync(
        Guid tenantId,
        Guid tableId,
        Guid areaId,
        string label,
        int seats,
        CancellationToken cancellationToken = default);

    Task<DiningCommandResult> DeleteTableAsync(Guid tenantId, Guid tableId, CancellationToken cancellationToken = default);

    Task<DiningCommandResult> AddTablesAsync(
        Guid tenantId,
        Guid areaId,
        IReadOnlyList<string> labels,
        int seats,
        CancellationToken cancellationToken = default);
}
