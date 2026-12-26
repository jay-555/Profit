namespace HospitalityOS.Application.Abstractions.Tenancy;
public sealed record OutletModifierPrice(Guid ModifierOptionId,decimal CatalogPrice,bool CatalogAvailable,decimal? PriceOverride,bool? OutletAvailable,decimal EffectivePrice,bool EffectiveAvailable);
public interface IOutletModifierRepository
{
    Task<OrderDataResult> ReadAsync(Guid tenant,Guid outlet,Guid actor,Guid option,CancellationToken ct);
    Task<OrderDataResult> WriteAsync(Guid tenant,Guid outlet,Guid actor,Guid option,decimal? price,bool available,bool reset,CancellationToken ct);
}
