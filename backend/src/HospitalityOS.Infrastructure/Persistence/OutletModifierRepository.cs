using HospitalityOS.Domain.Constants;
using HospitalityOS.Application.Abstractions.Tenancy;
using Microsoft.Extensions.Configuration;
using Npgsql;
using NpgsqlTypes;
namespace HospitalityOS.Infrastructure.Persistence;
public sealed class OutletModifierRepository(IConfiguration configuration):IOutletModifierRepository
{
    public Task<OrderDataResult> ReadAsync(Guid tenant,Guid outlet,Guid actor,Guid option,CancellationToken ct)
        => Execute(tenant,outlet,actor,option,false,null,true,false,ct);
    public Task<OrderDataResult> WriteAsync(Guid tenant,Guid outlet,Guid actor,Guid option,decimal? price,bool available,bool reset,CancellationToken ct)
        => Execute(tenant,outlet,actor,option,true,price,available,reset,ct);
    private async Task<OrderDataResult> Execute(Guid tenant,Guid outlet,Guid actor,Guid option,bool write,decimal? price,bool available,bool reset,CancellationToken ct)
    {
        if(option==Guid.Empty||!OutletVariantRules.ValidPrice(price))return new(400,Error:"Invalid option or price.");
        try{
            await using var c=new NpgsqlConnection(configuration.GetConnectionString("DefaultConnection")??throw new InvalidOperationException("Missing database connection"));
            await c.OpenAsync(ct);await using var tx=await c.BeginNamedTransactionAsync(ct);
            await LiveDiningRepository.Authorize(c,tx,tenant,outlet,actor,Permissions.TenantManage,ct);
            if(write){await CatalogTransactionLock.Acquire(c,tx,tenant,ct);await LiveDiningRepository.LockOutlet(c,tx,tenant,outlet,actor,ct);}
            NpgsqlCommand Sql(string sql){
                var cmd=new NpgsqlCommand(sql,c,tx);
                cmd.Parameters.AddWithValue("tenant",tenant);cmd.Parameters.AddWithValue("outlet",outlet);cmd.Parameters.AddWithValue("option",option);return cmd;
            }
            if(write){
                await using var check=Sql("SELECT 1 FROM public.modifier_options v JOIN public.modifier_groups g ON g.id=v.modifier_group_id AND g.tenant_id=v.tenant_id JOIN public.menu_items m ON m.id=g.menu_item_id AND m.tenant_id=g.tenant_id WHERE v.id=@option AND v.tenant_id=@tenant AND m.archived_at IS NULL FOR SHARE OF v,g,m");
                if(await check.ExecuteScalarAsync(ct) is null)return new(404);
                await using var change=Sql(reset?"DELETE FROM public.outlet_modifier_overrides WHERE tenant_id=@tenant AND outlet_id=@outlet AND modifier_option_id=@option":"""
                    INSERT INTO public.outlet_modifier_overrides(tenant_id,outlet_id,modifier_option_id,price_override,is_available,updated_by)
                    VALUES(@tenant,@outlet,@option,@price,@available,@actor)
                    ON CONFLICT(tenant_id,outlet_id,modifier_option_id) DO UPDATE SET price_override=excluded.price_override,is_available=excluded.is_available,updated_by=excluded.updated_by,updated_at=now()
                    """);
                if(!reset){change.Parameters.AddWithValue("price",NpgsqlDbType.Numeric,(object?)price??DBNull.Value);change.Parameters.AddWithValue("available",available);change.Parameters.AddWithValue("actor",actor);}
                await change.ExecuteNonQueryAsync(ct);
            }
            OutletModifierPrice result;
            await using(var read=Sql("""
                SELECT v.price,v.is_available,x.price_override,x.is_available,
                       m.is_available AND k.is_active AND k.archived_at IS NULL AND coalesce(o.is_enabled,true) AND coalesce(o.is_available,true)
                FROM public.modifier_options v JOIN public.modifier_groups g ON g.id=v.modifier_group_id AND g.tenant_id=v.tenant_id JOIN public.menu_items m ON m.id=g.menu_item_id AND m.tenant_id=g.tenant_id
                JOIN public.menu_categories k ON k.id=m.category_id AND k.tenant_id=m.tenant_id
                LEFT JOIN public.outlet_menu_items o ON o.menu_item_id=m.id AND o.tenant_id=@tenant AND o.outlet_id=@outlet
                LEFT JOIN public.outlet_modifier_overrides x ON x.modifier_option_id=v.id AND x.tenant_id=@tenant AND x.outlet_id=@outlet
                WHERE v.id=@option AND v.tenant_id=@tenant AND m.archived_at IS NULL
                """))
            await using(var rd=await read.ExecuteReaderAsync(ct)){
                if(!await rd.ReadAsync(ct))return new(404);
                var catalog=rd.GetDecimal(0);var global=rd.GetBoolean(1);
                decimal? over=rd.IsDBNull(2)?null:rd.GetDecimal(2);bool? local=rd.IsDBNull(3)?null:rd.GetBoolean(3);
                result=new(option,catalog,global,over,local,OutletVariantRules.Price(catalog,over),OutletVariantRules.Available(rd.GetBoolean(4),global,local));
            }
            await tx.CommitAsync(ct);return new(200,result);
        }catch(PostgresException e) when(e.SqlState==PostgresErrorCodes.UndefinedTable){return new(503,Error:"Modifier override schema unavailable.");}
        catch(PostgresException e) when(e.SqlState==PostgresErrorCodes.ForeignKeyViolation||e.SqlState==PostgresErrorCodes.DeadlockDetected||e.SqlState==PostgresErrorCodes.SerializationFailure){return new(409,Error:"Catalog changed; refresh.");}
    }
}
