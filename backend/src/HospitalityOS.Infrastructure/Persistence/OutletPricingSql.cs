using Microsoft.Extensions.Configuration;

namespace HospitalityOS.Infrastructure.Persistence;

/// <summary>Makes a query read this outlet's own size and add-on prices. The query must bind @tenant and @outlet.</summary>
internal static class OutletPricingSql
{
    // Only fixed SQL fragments are substituted; scope remains parameterized.
    public static string Apply(IConfiguration configuration, string sql)
    {
        var enabled=string.Equals(configuration["OutletPricing:Enabled"],"true",StringComparison.OrdinalIgnoreCase);
        string Source(string table,string key,string overrides)=>enabled
            ? $"(SELECT b.id,b.tenant_id,b.{key},b.name,coalesce(o.price_override,b.price) AS price,b.is_available AND coalesce(o.is_available,true) AS is_available,b.sort_order{(table=="modifier_options"?",b.dietary_type":"")} FROM public.{table} b LEFT JOIN public.{overrides} o ON o.tenant_id=b.tenant_id AND o.outlet_id=@outlet AND o.{(table=="menu_item_variants"?"variant_id":"modifier_option_id")}=b.id WHERE b.tenant_id=@tenant)"
            : $"public.{table}";
        return sql.Replace("public.menu_item_variants",Source("menu_item_variants","menu_item_id","outlet_variant_overrides"))
                  .Replace("public.modifier_options",Source("modifier_options","modifier_group_id","outlet_modifier_overrides"));
    }
}
