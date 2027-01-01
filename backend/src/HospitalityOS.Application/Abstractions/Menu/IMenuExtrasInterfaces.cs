using HospitalityOS.Application.DTOs.Menu;

namespace HospitalityOS.Application.Abstractions.Menu;

/// <summary>Shared add-on groups, timed menus and area prices. Every method throws MenuExtrasUnavailableException before the database update.</summary>
public interface IMenuExtrasRepository
{
    Task<IReadOnlyList<SharedAddonGroupDto>> GetSharedAddonGroupsAsync(Guid tenantId, CancellationToken cancellationToken = default);
    /// <summary>Adds the group when id is null. Writes its options to every dish that offers it. Returns null when the group is gone.</summary>
    Task<SharedAddonGroupDto?> SaveSharedAddonGroupAsync(Guid tenantId, Guid? id, SaveSharedAddonGroupRequest request, CancellationToken cancellationToken = default);
    /// <summary>The dishes that offered the group keep its add-ons as their own.</summary>
    Task<bool> DeleteSharedAddonGroupAsync(Guid tenantId, Guid id, CancellationToken cancellationToken = default);

    Task<IReadOnlyList<TimedMenuDto>> GetTimedMenusAsync(Guid tenantId, CancellationToken cancellationToken = default);
    Task<TimedMenuDto?> SaveTimedMenuAsync(Guid tenantId, Guid? id, SaveTimedMenuRequest request, CancellationToken cancellationToken = default);
    Task<bool> DeleteTimedMenuAsync(Guid tenantId, Guid id, CancellationToken cancellationToken = default);
    /// <summary>False when the restaurant's time zone is not one the database can tell the time in.</summary>
    Task<bool> TimeZoneWorksAsync(Guid tenantId, CancellationToken cancellationToken = default);

    Task<IReadOnlyList<AreaPricesDto>> GetAreaPricesAsync(Guid tenantId, CancellationToken cancellationToken = default);
    /// <summary>Returns null when the area is gone.</summary>
    Task<AreaPricesDto?> SaveAreaPricesAsync(Guid tenantId, Guid areaId, IReadOnlyList<AreaPriceDto> prices, CancellationToken cancellationToken = default);
}

public interface IMenuExtrasService
{
    Task<MenuResult<IReadOnlyList<SharedAddonGroupDto>>> GetSharedAddonGroupsAsync(Guid tenantId, CancellationToken cancellationToken = default);
    Task<MenuResult<SharedAddonGroupDto>> SaveSharedAddonGroupAsync(Guid tenantId, Guid? id, SaveSharedAddonGroupRequest request, CancellationToken cancellationToken = default);
    Task<MenuResult<bool>> DeleteSharedAddonGroupAsync(Guid tenantId, Guid id, CancellationToken cancellationToken = default);

    Task<MenuResult<IReadOnlyList<TimedMenuDto>>> GetTimedMenusAsync(Guid tenantId, CancellationToken cancellationToken = default);
    Task<MenuResult<TimedMenuDto>> SaveTimedMenuAsync(Guid tenantId, Guid? id, SaveTimedMenuRequest request, CancellationToken cancellationToken = default);
    Task<MenuResult<bool>> DeleteTimedMenuAsync(Guid tenantId, Guid id, CancellationToken cancellationToken = default);

    Task<MenuResult<IReadOnlyList<AreaPricesDto>>> GetAreaPricesAsync(Guid tenantId, CancellationToken cancellationToken = default);
    Task<MenuResult<AreaPricesDto>> SaveAreaPricesAsync(Guid tenantId, Guid areaId, SaveAreaPricesRequest request, CancellationToken cancellationToken = default);
}
