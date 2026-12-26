using HospitalityOS.Application.Abstractions.Tenancy;
using Npgsql;
namespace HospitalityOS.Infrastructure.Persistence;
public sealed partial class OrderRepository
{
    public Task<OrderDataResult> ValidateModifiersAsync(Guid tenant,Guid outlet,Guid actor,Guid menuItem,IReadOnlyList<Guid> optionIds,CancellationToken ct)
    {
        if(menuItem==Guid.Empty || !OrderModifierRules.ValidIds(optionIds))
            return Task.FromResult(new OrderDataResult(400,Error:"Invalid modifier identifiers."));
        return Data(tenant,outlet,actor,false,async(c,tx)=>{
            await using(var cmd=Scoped(c,tx,tenant,outlet,"""
                SELECT 1 FROM public.menu_items m
                JOIN public.menu_categories k ON k.id=m.category_id AND k.tenant_id=m.tenant_id
                LEFT JOIN public.outlet_menu_items o ON o.menu_item_id=m.id AND o.tenant_id=m.tenant_id AND o.outlet_id=@outlet
                WHERE m.id=@menu AND m.tenant_id=@tenant AND m.archived_at IS NULL AND m.is_available
                  AND k.is_active AND k.archived_at IS NULL AND coalesce(o.is_enabled,true) AND coalesce(o.is_available,true)
                """)){
                cmd.Parameters.AddWithValue("menu",menuItem);
                if(await cmd.ExecuteScalarAsync(ct) is null) return new(409,Error:"Menu item unavailable.");
            }
            var groups=new List<ModifierGroupRule>();var options=new List<ModifierOptionRule>();
            await using(var cmd=Scoped(c,tx,tenant,outlet,EffectiveSql("""
                SELECT g.id,g.min_selections,g.max_selections,x.id,x.is_available
                FROM public.modifier_groups g
                LEFT JOIN public.modifier_options x ON x.modifier_group_id=g.id AND x.tenant_id=g.tenant_id AND x.id=ANY(@ids)
                WHERE g.menu_item_id=@menu AND g.tenant_id=@tenant
                """))){
                cmd.Parameters.AddWithValue("menu",menuItem);
                cmd.Parameters.AddWithValue("ids",optionIds.ToArray());
                await using var rd=await cmd.ExecuteReaderAsync(ct);
                while(await rd.ReadAsync(ct)){
                    var id=rd.GetGuid(0);
                    if(!groups.Any(g=>g.Id==id))groups.Add(new(id,rd.GetInt32(1),rd.GetInt32(2)));
                    if(!rd.IsDBNull(3))options.Add(new(rd.GetGuid(3),id,rd.GetBoolean(4)));
                }
            }
            return OrderModifierRules.ValidSelection(optionIds,groups,options)
                ?new(200,new {valid=true}):new(409,Error:"Modifier selection violates availability, ownership or group limits.");
        },ct);
    }
}
