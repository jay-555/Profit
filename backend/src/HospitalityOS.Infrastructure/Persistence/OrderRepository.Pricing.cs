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
            return new(200,new {variants,options});
        },ct);
}
