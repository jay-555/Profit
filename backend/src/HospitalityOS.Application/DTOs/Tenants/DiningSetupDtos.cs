namespace HospitalityOS.Application.DTOs.Tenants;

public sealed record DiningTableDto(Guid Id, string Label, int Seats);

public sealed record DiningAreaDto(Guid Id, string Name, IReadOnlyList<DiningTableDto> Tables);

public sealed record DiningFloorDto(IReadOnlyList<DiningAreaDto> Areas);

public enum DiningStatus
{
    Ok,
    TenantMissing,
    OutletMissing,
    NotFound,
    Invalid,
    Conflict,
    HasTables
}

public sealed record DiningCommandResult(
    DiningStatus Status,
    DiningFloorDto? Floor = null,
    string? ErrorMessage = null);
