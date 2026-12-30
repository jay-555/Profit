namespace HospitalityOS.Application.DTOs.Menu;

public sealed record SharedAddonOptionDto(Guid Id, string Name, decimal Price, string DietaryType, bool IsAvailable, int SortOrder);

/// <summary>An add-on group kept in one place. DishIds are the dishes that offer it.</summary>
public sealed record SharedAddonGroupDto(
    Guid Id,
    string Name,
    int MinSelections,
    int MaxSelections,
    IReadOnlyList<SharedAddonOptionDto> Options,
    IReadOnlyList<Guid> DishIds);

public sealed record SaveSharedAddonGroupRequest(
    string Name,
    int MinSelections,
    int MaxSelections,
    IReadOnlyList<UpsertModifierOptionRequest>? Options,
    IReadOnlyList<Guid>? DishIds);

/// <summary>Days run from 0, Sunday, to 6. A menu that ends before it starts runs past midnight.</summary>
public sealed record TimedMenuDto(
    Guid Id,
    string Name,
    IReadOnlyList<int> Days,
    TimeOnly StartsAt,
    TimeOnly EndsAt,
    bool IsOnNow,
    IReadOnlyList<Guid> DishIds);

public sealed record SaveTimedMenuRequest(
    string Name,
    IReadOnlyList<int>? Days,
    TimeOnly StartsAt,
    TimeOnly EndsAt,
    IReadOnlyList<Guid>? DishIds);

/// <summary>What a dish costs in an area, or one of its sizes when VariantId is set.</summary>
public sealed record AreaPriceDto(Guid MenuItemId, Guid? VariantId, decimal Price);

public sealed record AreaPricesDto(Guid AreaId, string AreaName, Guid OutletId, string OutletName, IReadOnlyList<AreaPriceDto> Prices);

/// <summary>Every price of the area. A dish or size left out goes back to its usual price.</summary>
public sealed record SaveAreaPricesRequest(IReadOnlyList<AreaPriceDto>? Prices);

/// <summary>Raised when these features are used before their database update is applied.</summary>
public sealed class MenuExtrasUnavailableException : Exception { }

/// <summary>Raised when takeaway and delivery prices, category defaults, return times or photos are used before their database update.</summary>
public sealed class MenuOrderPricesUnavailableException : Exception { }

public sealed record MenuPhoto(string ContentType, byte[] Content);

/// <summary>Raised when a dish names a shared add-on group that no longer exists.</summary>
public sealed class SharedAddonGroupMissingException : Exception { }

/// <summary>Raised when a dish or size cannot go because a combo holds it.</summary>
public sealed class UsedInComboException : Exception { }
