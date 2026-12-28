using HospitalityOS.Application.Abstractions.Tenancy;
using Npgsql;
namespace HospitalityOS.Infrastructure.Persistence;
public sealed partial class OrderRepository
{
    private string EffectiveSql(string sql) => OutletPricingSql.Apply(configuration,sql);
    public Task<OrderDataResult> EffectivePricesAsync(Guid tenant,Guid outlet,Guid actor,CancellationToken ct)
        => Data(tenant,outlet,actor,false,async(c,tx)=>{
            var variants=new List<EffectiveSelectionPrice>();var options=new List<EffectiveSelectionPrice>();
            foreach(var (table,rows) in new[]{("public.menu_item_variants",variants),("public.modifier_options",options)}){
                await using var cmd=Scoped(c,tx,tenant,outlet,EffectiveSql($"SELECT x.id,x.price,x.is_available FROM {table} x WHERE x.tenant_id=@tenant"));
                await using var rd=await cmd.ExecuteReaderAsync(ct);
                while(await rd.ReadAsync(ct))rows.Add(new(rd.GetGuid(0),rd.GetDecimal(1),rd.GetBoolean(2)));
            }
            var extras=await MenuExtrasSql.ForAsync(c,tx,ct);
            var areaPrices=new List<AreaDishPrice>();var notOnSale=new List<DishNotOnSale>();
            if(extras.Applied){
                await using(var cmd=Scoped(c,tx,tenant,outlet,"SELECT area_id,menu_item_id,variant_id,price FROM public.area_menu_prices WHERE tenant_id=@tenant AND outlet_id=@outlet"))
                await using(var rd=await cmd.ExecuteReaderAsync(ct))
                    while(await rd.ReadAsync(ct))areaPrices.Add(new(rd.GetGuid(0),rd.GetGuid(1),rd.IsDBNull(2)?null:rd.GetGuid(2),rd.GetDecimal(3)));
                await using(var cmd=Scoped(c,tx,tenant,outlet,EffectiveSql($"""
                    SELECT m.id,CASE WHEN {extras.ServedNow} THEN NULL ELSE (SELECT string_agg(tm.name||' '||to_char(tm.starts_at,'HH24:MI')||' to '||to_char(tm.ends_at,'HH24:MI'),', ' ORDER BY tm.starts_at,tm.name)
                        FROM public.timed_menu_items ti JOIN public.timed_menus tm ON tm.id=ti.timed_menu_id WHERE ti.menu_item_id=m.id) END
                    FROM public.menu_items m WHERE m.tenant_id=@tenant AND m.archived_at IS NULL AND NOT {extras.OnSale}
                    """)))
                await using(var rd=await cmd.ExecuteReaderAsync(ct))
                    while(await rd.ReadAsync(ct))notOnSale.Add(new(rd.GetGuid(0),rd.IsDBNull(1)?null:rd.GetString(1)));
            }
            return new(200,new {variants,options,areaPrices,notOnSale});
        },ct);
}
