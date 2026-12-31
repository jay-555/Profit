using HospitalityOS.Application.DTOs.Menu;

namespace HospitalityOS.Application.Abstractions.Menu;

/// <summary>Photos of dishes. Both methods throw MenuOrderPricesUnavailableException before the database update.</summary>
public interface IMenuPhotoRepository
{
    /// <summary>Stores a photo, and clears out this restaurant's photos that no dish has used for a day.</summary>
    Task<Guid> SaveAsync(Guid tenantId, MenuPhoto photo, CancellationToken cancellationToken = default);
    Task<MenuPhoto?> FindAsync(Guid id, CancellationToken cancellationToken = default);
}

public interface IStockReturns
{
    /// <summary>Puts sold out dishes back in stock when their time has come. Returns how many, or 0 before the database update.</summary>
    Task<int> ReturnDueAsync(CancellationToken cancellationToken = default);
}
