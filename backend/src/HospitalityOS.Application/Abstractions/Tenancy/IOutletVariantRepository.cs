namespace HospitalityOS.Application.Abstractions.Tenancy;
public sealed record OutletVariantPrice(Guid VariantId,decimal CatalogPrice,bool CatalogAvailable,decimal? PriceOverride,bool? OutletAvailable,decimal EffectivePrice,bool EffectiveAvailable);
public static class OutletVariantRules
{
    public static bool ValidPrice(decimal? price)=>price is null || (price>=0 && price<=99999999.99m && decimal.Round(price.Value,2)==price.Value);
    public static decimal Price(decimal catalog,decimal? value)=>value??catalog;
    public static bool Available(bool parent,bool catalog,bool? value)=>parent&&catalog&&(value??true);
}
public interface IOutletVariantRepository
{
    Task<OrderDataResult> ReadAsync(Guid tenant,Guid outlet,Guid actor,Guid variant,CancellationToken ct);
    Task<OrderDataResult> WriteAsync(Guid tenant,Guid outlet,Guid actor,Guid variant,decimal? price,bool available,bool reset,CancellationToken ct);
}
