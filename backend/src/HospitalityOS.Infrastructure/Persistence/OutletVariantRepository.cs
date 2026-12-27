using HospitalityOS.Domain.Constants;
using HospitalityOS.Application.Abstractions.Tenancy;
using Microsoft.Extensions.Configuration;
using Npgsql;
using NpgsqlTypes;
namespace HospitalityOS.Infrastructure.Persistence;
public sealed class OutletVariantRepository(IConfiguration configuration):IOutletVariantRepository
{
    public Task<OrderDataResult> ReadAsync(Guid tenant,Guid outlet,Guid actor,Guid variant,CancellationToken ct)
        => Execute(tenant,outlet,actor,variant,false,null,true,false,ct);
    public Task<OrderDataResult> WriteAsync(Guid tenant,Guid outlet,Guid actor,Guid variant,decimal? price,bool available,bool reset,CancellationToken ct)
        => Execute(tenant,outlet,actor,variant,true,price,available,reset,ct);
    private async Task<OrderDataResult> Execute(Guid tenant,Guid outlet,Guid actor,Guid variant,bool write,decimal? price,bool available,bool reset,CancellationToken ct)
    {
        if(variant==Guid.Empty||!OutletVariantRules.ValidPrice(price))return new(400,Error:"Invalid variant or price.");
        try{
            await using var c=new NpgsqlConnection(configuration.GetConnectionString("DefaultConnection")??throw new InvalidOperationException("Missing database connection"));
            await c.OpenAsync(ct);await using var tx=await c.BeginNamedTransactionAsync(ct);
            await LiveDiningRepository.Authorize(c,tx,tenant,outlet,actor,Permissions.TenantManage,ct);
            if(write){await CatalogTransactionLock.Acquire(c,tx,tenant,ct);await LiveDiningRepository.LockOutlet(c,tx,tenant,outlet,actor,ct);}
            NpgsqlCommand Sql(string sql){
                var cmd=new NpgsqlCommand(sql,c,tx);
                cmd.Parameters.AddWithValue("tenant",tenant);cmd.Parameters.AddWithValue("outlet",outlet);cmd.Parameters.AddWithValue("variant",variant);return cmd;
            }
            if(write){
                await using var check=Sql("SELECT 1 FROM public.menu_item_variants v JOIN public.menu_items m ON m.id=v.menu_item_id AND m.tenant_id=v.tenant_id WHERE v.id=@variant AND v.tenant_id=@tenant AND m.archived_at IS NULL FOR SHARE OF v,m");
                if(await check.ExecuteScalarAsync(ct) is null)return new(404);
                await using var change=Sql(reset?"DELETE FROM public.outlet_variant_overrides WHERE tenant_id=@tenant AND outlet_id=@outlet AND variant_id=@variant":"""
                    INSERT INTO public.outlet_variant_overrides(tenant_id,outlet_id,variant_id,price_override,is_available,updated_by)
                    VALUES(@tenant,@outlet,@variant,@price,@available,@actor)
                    ON CONFLICT(tenant_id,outlet_id,variant_id) DO UPDATE SET price_override=excluded.price_override,is_available=excluded.is_available,updated_by=excluded.updated_by,updated_at=now()
                    """);
                if(!reset){change.Parameters.AddWithValue("price",NpgsqlDbType.Numeric,(object?)price??DBNull.Value);change.Parameters.AddWithValue("available",available);change.Parameters.AddWithValue("actor",actor);}
                await change.ExecuteNonQueryAsync(ct);
            }
            OutletVariantPrice result;
            await using(var read=Sql("""
                SELECT v.price,v.is_available,x.price_override,x.is_available,
                       m.is_available AND k.is_active AND k.archived_at IS NULL AND coalesce(o.is_enabled,true) AND coalesce(o.is_available,true)
                FROM public.menu_item_variants v JOIN public.menu_items m ON m.id=v.menu_item_id AND m.tenant_id=v.tenant_id
                JOIN public.menu_categories k ON k.id=m.category_id AND k.tenant_id=m.tenant_id
                LEFT JOIN public.outlet_menu_items o ON o.menu_item_id=m.id AND o.tenant_id=@tenant AND o.outlet_id=@outlet
                LEFT JOIN public.outlet_variant_overrides x ON x.variant_id=v.id AND x.tenant_id=@tenant AND x.outlet_id=@outlet
                WHERE v.id=@variant AND v.tenant_id=@tenant AND m.archived_at IS NULL
                """))
            await using(var rd=await read.ExecuteReaderAsync(ct)){
                if(!await rd.ReadAsync(ct))return new(404);
                var catalog=rd.GetDecimal(0);var global=rd.GetBoolean(1);
                decimal? over=rd.IsDBNull(2)?null:rd.GetDecimal(2);bool? local=rd.IsDBNull(3)?null:rd.GetBoolean(3);
                result=new(variant,catalog,global,over,local,OutletVariantRules.Price(catalog,over),OutletVariantRules.Available(rd.GetBoolean(4),global,local));
            }
            await tx.CommitAsync(ct);return new(200,result);
        }catch(PostgresException e) when(e.SqlState==PostgresErrorCodes.UndefinedTable){return new(503,Error:"Variant override schema unavailable.");}
        catch(PostgresException e) when(e.SqlState==PostgresErrorCodes.ForeignKeyViolation||e.SqlState==PostgresErrorCodes.DeadlockDetected||e.SqlState==PostgresErrorCodes.SerializationFailure){return new(409,Error:"Catalog changed; refresh.");}
    }
}
