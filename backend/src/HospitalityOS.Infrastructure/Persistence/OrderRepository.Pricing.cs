using HospitalityOS.Application.Abstractions.Tenancy;
using Npgsql;
namespace HospitalityOS.Infrastructure.Persistence;
public sealed partial class OrderRepository
{
    // Only fixed SQL fragments are substituted; scope remains parameterized.
    private string EffectiveSql(string sql)
    {
        var enabled=string.Equals(configuration["OutletPricing:Enabled"],"true",StringComparison.OrdinalIgnoreCase);
        string Source(string table,string key,string overrides)=>enabled
            ? $"(SELECT b.id,b.tenant_id,b.{key},b.name,coalesce(o.price_override,b.price) AS price,b.is_available AND coalesce(o.is_available,true) AS is_available FROM public.{table} b LEFT JOIN public.{overrides} o ON o.tenant_id=b.tenant_id AND o.outlet_id=@outlet AND o.{(table=="menu_item_variants"?"variant_id":"modifier_option_id")}=b.id WHERE b.tenant_id=@tenant)"
            : $"public.{table}";
        return sql.Replace("public.menu_item_variants",Source("menu_item_variants","menu_item_id","outlet_variant_overrides"))
                  .Replace("public.modifier_options",Source("modifier_options","modifier_group_id","outlet_modifier_overrides"));
    }
    public Task<OrderDataResult> EffectivePricesAsync(Guid tenant,Guid outlet,Guid actor,CancellationToken ct)
        => Data(tenant,outlet,actor,false,async(c,tx)=>{
            var variants=new List<EffectiveSelectionPrice>();var options=new List<EffectiveSelectionPrice>();
            foreach(var (table,rows) in new[]{("public.menu_item_variants",variants),("public.modifier_options",options)}){
                await using var cmd=Scoped(c,tx,tenant,outlet,EffectiveSql($"SELECT x.id,x.price,x.is_available FROM {table} x WHERE x.tenant_id=@tenant"));
                await using var rd=await cmd.ExecuteReaderAsync(ct);
                while(await rd.ReadAsync(ct))rows.Add(new(rd.GetGuid(0),rd.GetDecimal(1),rd.GetBoolean(2)));
            }
            return new(200,new {variants,options});
        },ct);
}
