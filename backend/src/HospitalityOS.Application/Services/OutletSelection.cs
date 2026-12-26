using HospitalityOS.Application.DTOs.Menu;
namespace HospitalityOS.Application.Services;
public static class OutletSelection
{
    public static bool TryParse(string?[] values, out Guid id)
    {
        id = Guid.Empty;
        return values.Length == 1 && !string.IsNullOrWhiteSpace(values[0]) && Guid.TryParse(values[0], out id) && id != Guid.Empty;
    }
    public static IReadOnlyList<OutletDto> Accessible(Guid tenantId, IEnumerable<OutletDto> outlets) =>
        outlets.Where(o => o.TenantId == tenantId && o.IsActive).ToArray();
    public static IReadOnlyList<OutletDto> Assigned(Guid tenantId, IEnumerable<OutletDto> outlets, IEnumerable<Guid> assignedIds)
    {
        var ids = assignedIds.ToHashSet();
        return Accessible(tenantId, outlets).Where(o => ids.Contains(o.Id)).ToArray();
    }
}
