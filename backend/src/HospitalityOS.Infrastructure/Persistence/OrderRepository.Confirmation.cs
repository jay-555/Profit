using HospitalityOS.Application.Abstractions.Tenancy;
using Npgsql;
namespace HospitalityOS.Infrastructure.Persistence;
public sealed partial class OrderRepository
{
    public Task<OrderDataResult> ConfirmAsync(Guid tenant,Guid outlet,Guid actor,Guid order,long version,CancellationToken ct,decimal? expectedSubtotal=null,bool customerAcknowledged=false)
    {
        if(order==Guid.Empty || version<0 || (expectedSubtotal.HasValue&&(expectedSubtotal.Value<0||decimal.Round(expectedSubtotal.Value,2)!=expectedSubtotal.Value))) return Task.FromResult(new OrderDataResult(400,Error:"Order and expected version are required."));
        return Data(tenant,outlet,actor,true,(c,tx)=>ConfirmInTransactionAsync(c,tx,tenant,outlet,actor,order,version,ct,expectedSubtotal,customerAcknowledged),ct);
    }

    private async Task<OrderDataResult> ConfirmInTransactionAsync(NpgsqlConnection c,NpgsqlTransaction tx,
        Guid tenant,Guid outlet,Guid actor,Guid order,long version,CancellationToken ct,decimal? expectedSubtotal,bool customerAcknowledged)
    {
        var header=await LoadHeader(c,tx,tenant,outlet,order,true,ct);
        if(header is null) return new(404);
        if(header.Status!="draft" || header.Version!=version) return new(409,Error:"Order changed or is not a draft.");
        NpgsqlCommand Sql(string sql){
            var cmd=Scoped(c,tx,tenant,outlet,EffectiveSql(sql));
            cmd.Parameters.AddWithValue("order",order);
            return cmd;
        }
        // Data holds the tenant/member authorization locks; resolve the actual DB role, never client mode.
        string role;
        await using(var membership=Sql("SELECT role FROM public.tenant_members WHERE tenant_id=@tenant AND user_id=@actor AND is_active")){
            membership.Parameters.AddWithValue("actor",actor);
            role=(string?)await membership.ExecuteScalarAsync(ct) ?? throw new LiveDiningAccessException();
        }
        if(!WaiterConfirmationRules.Allows(role,customerAcknowledged,expectedSubtotal))
            return new(400,Error:"Waiter confirmation requires customer acknowledgment and the reviewed subtotal.");
        await using(var active=Sql("SELECT 1 FROM public.dining_sessions WHERE id=@session AND tenant_id=@tenant AND outlet_id=@outlet AND closed_at IS NULL FOR UPDATE")){
            active.Parameters.AddWithValue("session",header.SessionId);
            if(await active.ExecuteScalarAsync(ct) is null) return new(409,Error:"This visit is closed.");
        }
        var details=await Details(c,tx,tenant,outlet,header,ct);
        if(expectedSubtotal.HasValue&&details.Subtotal!=expectedSubtotal.Value)return new(409,Error:"Reviewed subtotal changed. Refresh and review the order again.");
        if(!OrderLifecycle.CanConfirm(header.Status,details.Items.Count)) return new(409,Error:"Cannot confirm an empty order.");
        // Base and variant items. Reject changed prices/tax classification rather than silently repricing.
        // A draft never carries a typed price, so a dish that became open price since must be added again.
        // One statement snapshot for all catalog checks. Data acquires the tenant catalog lock;
        // writers bypassing that lock are not coordinated.
        if(await DraftCatalogChanged(c,tx,tenant,outlet,order,ct)) return new(409,Error:"Menu availability, price, tax category or required selections changed. Review and re-add affected items.");
        await using(var update=Sql("""
            WITH confirmed AS (
                UPDATE public.restaurant_orders SET status='confirmed',version=version+1,
                    updated_at=GREATEST(updated_at,clock_timestamp())
                WHERE id=@order AND tenant_id=@tenant AND outlet_id=@outlet AND status='draft' AND version=@version
                RETURNING version,updated_at
            )
            INSERT INTO public.restaurant_order_events(order_id,tenant_id,outlet_id,version,event_type,actor_id,reason,occurred_at)
            SELECT @order,@tenant,@outlet,version,'confirmed',@actor,@reason,updated_at FROM confirmed
            """)){
            update.Parameters.AddWithValue("version",version);
            update.Parameters.AddWithValue("actor",actor);
            update.Parameters.AddWithValue("reason",NpgsqlTypes.NpgsqlDbType.Text, customerAcknowledged && expectedSubtotal.HasValue ? "customer_acknowledged" : (object)DBNull.Value);
            if(await update.ExecuteNonQueryAsync(ct)!=1) return new(409,Error:"Order version conflict.");
        }
        return new(200,details with {Order=header with {Status="confirmed",Version=version+1}});
    }

    /// <summary>True when any item on this draft no longer matches the live menu (availability, price, tax class, name or required choices).</summary>
    private async Task<bool> DraftCatalogChanged(NpgsqlConnection c,NpgsqlTransaction tx,Guid tenant,Guid outlet,Guid order,CancellationToken ct)
    {
        var extras=await MenuExtrasSql.ForAsync(c,tx,ct);
        await using var validate=Scoped(c,tx,tenant,outlet,EffectiveSql($"""
                SELECT EXISTS(
                    SELECT 1 FROM public.restaurant_order_items i
                    LEFT JOIN public.menu_items m ON m.id=i.menu_item_id AND m.tenant_id=i.tenant_id
                    LEFT JOIN public.menu_categories k ON k.id=m.category_id AND k.tenant_id=m.tenant_id
                    LEFT JOIN public.outlet_menu_items o ON o.menu_item_id=m.id AND o.tenant_id=i.tenant_id AND o.outlet_id=i.outlet_id
                    LEFT JOIN public.menu_item_variants v ON v.id=i.variant_id AND v.menu_item_id=m.id AND v.tenant_id=m.tenant_id
                    WHERE i.order_id=@order AND i.tenant_id=@tenant AND i.outlet_id=@outlet
                      AND NOT coalesce((to_jsonb(i)->>'is_open_item')::boolean,false)
                      AND (
                        m.id IS NULL OR k.id IS NULL OR m.archived_at IS NOT NULL OR NOT m.is_available
                        OR k.archived_at IS NOT NULL OR NOT k.is_active
                        OR NOT coalesce(o.is_enabled,true) OR NOT coalesce(o.is_available,true)
                        OR {IsOpenPriceSql} OR NOT {extras.OnSale}
                        OR i.unit_price IS DISTINCT FROM coalesce({extras.AreaPrice(MenuExtrasSql.AreaOfOrder,"i.variant_id")},{extras.OrderPrice(MenuExtrasSql.OrderTypeOfOrder,"i.variant_id",
                            "(CASE WHEN i.variant_id IS NOT NULL THEN v.price ELSE coalesce(o.price_override,m.base_price) END)",
                            $"(CASE WHEN i.variant_id IS NOT NULL THEN {MenuExtrasSql.ListedSizePrice("i.variant_id")} ELSE m.base_price END)")})
                        OR i.tax_category IS DISTINCT FROM m.tax_category
                        OR i.item_name IS DISTINCT FROM m.name
                        OR (i.variant_id IS NOT NULL AND i.variant_name IS DISTINCT FROM v.name)
                        OR (i.variant_id IS NOT NULL AND (v.id IS NULL OR NOT v.is_available))
                        OR EXISTS(
                            SELECT 1 FROM public.restaurant_order_item_modifiers s
                            LEFT JOIN public.modifier_options x ON x.id=s.modifier_option_id AND x.tenant_id=i.tenant_id
                            LEFT JOIN public.modifier_groups g ON g.id=x.modifier_group_id AND g.tenant_id=i.tenant_id AND g.menu_item_id=i.menu_item_id
                            WHERE s.order_item_id=i.id AND s.tenant_id=i.tenant_id AND s.outlet_id=i.outlet_id AND s.modifier_option_id<>i.menu_item_id
                              AND (g.id IS NULL OR x.id IS NULL OR NOT x.is_available OR s.unit_price IS DISTINCT FROM x.price OR s.option_name IS DISTINCT FROM x.name OR s.group_name IS DISTINCT FROM g.name)
                        )
                        OR coalesce((SELECT s.unit_price FROM public.restaurant_order_item_modifiers s WHERE s.order_item_id=i.id AND s.modifier_option_id=i.menu_item_id),0)
                            <>CASE WHEN {MenuExtrasSql.PackedOrder} THEN {MenuExtrasSql.PackingCharge} ELSE 0 END
                        OR (i.variant_id IS NULL AND EXISTS(SELECT 1 FROM public.menu_item_variants x WHERE x.menu_item_id=m.id AND x.tenant_id=m.tenant_id))
                        OR EXISTS(
                            SELECT 1 FROM public.modifier_groups g WHERE g.menu_item_id=m.id AND g.tenant_id=i.tenant_id
                              AND (SELECT count(*) FROM public.restaurant_order_item_modifiers s
                                   JOIN public.modifier_options x ON x.id=s.modifier_option_id AND x.tenant_id=i.tenant_id AND x.modifier_group_id=g.id
                                   WHERE s.order_item_id=i.id AND s.tenant_id=i.tenant_id AND s.outlet_id=i.outlet_id)
                                  NOT BETWEEN g.min_selections AND g.max_selections
                        )
                      )
                )
                """));
        validate.Parameters.AddWithValue("order",order);
        return (bool)(await validate.ExecuteScalarAsync(ct))!;
    }
}
