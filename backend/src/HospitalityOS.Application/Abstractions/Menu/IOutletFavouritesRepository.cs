namespace HospitalityOS.Application.Abstractions.Menu;

/// <summary>Available is false until the database has the favourites table.</summary>
public sealed record OutletFavourites(bool Available, IReadOnlyList<Guid> ItemIds);

public enum FavouriteWriteResult { Saved, UnknownDish, NotSetUp }

public interface IOutletFavouritesRepository
{
    Task<OutletFavourites> GetAsync(Guid tenantId, Guid outletId, CancellationToken ct);
    Task<FavouriteWriteResult> AddAsync(Guid tenantId, Guid outletId, Guid menuItemId, Guid userId, CancellationToken ct);
    Task<FavouriteWriteResult> RemoveAsync(Guid tenantId, Guid outletId, Guid menuItemId, CancellationToken ct);
}
