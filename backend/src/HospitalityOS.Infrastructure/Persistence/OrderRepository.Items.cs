using HospitalityOS.Domain.Constants;
using Microsoft.Extensions.Configuration;
using HospitalityOS.Application.Abstractions.Tenancy;
using Npgsql;
namespace HospitalityOS.Infrastructure.Persistence;
public sealed partial class OrderRepository
{
    public Task<OrderDataResult> ListAsync(Guid tenant,Guid outlet,Guid actor,Guid? session,int offset,int limit,CancellationToken ct)
    {
        if(offset<0 || limit is <1 or >100 || session==Guid.Empty) return Task.FromResult(new OrderDataResult(400,Error:"Invalid paging or visit."));
        return Data(tenant,outlet,actor,false,async (c,tx)=>{
            string? billingMode = null;
            var atomicEntry = configuration.GetValue<bool>("Orders:AtomicFirstItemEnabled");
            var unifiedDispatch = UnifiedDispatchEnabled;
            if (session is Guid sessionId)
            {
                await using var mode = Scoped(c,tx,tenant,outlet,"SELECT to_jsonb(s)->>'billing_mode' FROM public.dining_sessions s WHERE s.id=@session AND s.tenant_id=@tenant AND s.outlet_id=@outlet AND s.closed_at IS NULL");
                mode.Parameters.AddWithValue("session", sessionId);
                billingMode = await mode.ExecuteScalarAsync(ct) as string;
            }
            await using var cmd=Scoped(c,tx,tenant,outlet,"SELECT id,session_id,status,currency,version FROM public.restaurant_orders WHERE tenant_id=@tenant AND outlet_id=@outlet"+(session.HasValue?" AND session_id=@session":"")+" ORDER BY created_at DESC,id DESC LIMIT @limit OFFSET @offset");
            if(session.HasValue) cmd.Parameters.AddWithValue("session",session.Value);
            cmd.Parameters.AddWithValue("limit",limit+1);cmd.Parameters.AddWithValue("offset",offset);
            var rows=new List<OrderHeader>();
            await using(var rd=await cmd.ExecuteReaderAsync(ct)) while(await rd.ReadAsync(ct)) rows.Add(Header(rd));
            return new(200,new OrderPage(rows.Take(limit).ToArray(),offset,limit,rows.Count>limit,
                atomicEntry ? billingMode : null, unifiedDispatch && billingMode == "session",billingMode == "session"));
        },ct);
    }
    public Task<OrderDataResult> DetailsAsync(Guid tenant,Guid outlet,Guid actor,Guid order,CancellationToken ct)
        => Data(tenant,outlet,actor,false,async(c,tx)=>{
            var header=await LoadHeader(c,tx,tenant,outlet,order,false,ct);
            return header is null?new(404):new(200,await Details(c,tx,tenant,outlet,header,ct));
        },ct);
    public Task<OrderDataResult> ChangeItemAsync(Guid tenant,Guid outlet,Guid actor,Guid order,Guid item,Guid? menuItem,long version,int quantity,string? notes,OrderItemAction action,CancellationToken ct,Guid? variantId=null,IReadOnlyList<Guid>? modifierOptionIds=null,decimal? expectedLineTotal=null)
    {
        var ids=modifierOptionIds?.ToArray()??Array.Empty<Guid>();
        if((expectedLineTotal.HasValue&&(expectedLineTotal.Value<0||decimal.Round(expectedLineTotal.Value,2)!=expectedLineTotal.Value||action is not (OrderItemAction.Add or OrderItemAction.Customize))) || !OrderModifierRules.ValidIds(ids) || (action!=OrderItemAction.Add && action!=OrderItemAction.Customize && ids.Length>0) || order==Guid.Empty || item==Guid.Empty || version<0 || !Enum.IsDefined(action) || variantId==Guid.Empty || (action!=OrderItemAction.Add && action!=OrderItemAction.Customize && variantId.HasValue) ||
            (action!=OrderItemAction.Remove && !OrderItemRules.Valid(quantity,notes)) ||
            (action==OrderItemAction.Add && (menuItem is null || menuItem==Guid.Empty)))
            return Task.FromResult(new OrderDataResult(400,Error:"Invalid item request."));
        return Data(tenant,outlet,actor,true,(c,tx)=>ChangeItemInTransactionAsync(c,tx,tenant,outlet,actor,order,item,menuItem,version,quantity,notes,action,ct,variantId,ids,expectedLineTotal),ct);
    }

    private async Task<OrderDataResult> ChangeItemInTransactionAsync(
        NpgsqlConnection c, NpgsqlTransaction tx, Guid tenant, Guid outlet, Guid actor,
        Guid order, Guid item, Guid? menuItem, long version, int quantity, string? notes,
        OrderItemAction action, CancellationToken ct, Guid? variantId, Guid[] ids, decimal? expectedLineTotal)
    {
        var header=await LoadHeader(c,tx,tenant,outlet,order,true,ct);
        if(header is null) return new(404);
        if(header.Status!="draft" || header.Version!=version) return new(409,Error:"Order changed or is not a draft.");
        NpgsqlCommand Sql(string sql){
            var cmd=Scoped(c,tx,tenant,outlet,EffectiveSql(sql));
            cmd.Parameters.AddWithValue("order",order);cmd.Parameters.AddWithValue("item",item);
            return cmd;
        }
        await using(var active=Sql("SELECT 1 FROM public.dining_sessions WHERE id=@session AND tenant_id=@tenant AND outlet_id=@outlet AND closed_at IS NULL FOR UPDATE")){
            active.Parameters.AddWithValue("session",header.SessionId);
            if(await active.ExecuteScalarAsync(ct) is null) return new(409,Error:"This visit is closed.");
        }
        if(action==OrderItemAction.Customize){
            await using var existing=Sql("SELECT menu_item_id FROM public.restaurant_order_items WHERE id=@item AND order_id=@order AND tenant_id=@tenant AND outlet_id=@outlet FOR UPDATE");
            if(await existing.ExecuteScalarAsync(ct) is not Guid originalMenu) return new(404,Error:"Editable order item not found.");
            menuItem=originalMenu;
            await using var children=Sql("DELETE FROM public.restaurant_order_item_modifiers WHERE order_item_id=@item AND tenant_id=@tenant AND outlet_id=@outlet");
            await children.ExecuteNonQueryAsync(ct);
            await using var old=Sql("DELETE FROM public.restaurant_order_items WHERE id=@item AND order_id=@order AND tenant_id=@tenant AND outlet_id=@outlet");
            if(await old.ExecuteNonQueryAsync(ct)!=1)return new(409,Error:"Order item changed.");
        }
        if(action==OrderItemAction.Add || action==OrderItemAction.Customize){
            if(await InsertLineSnapshotAsync(c,tx,tenant,outlet,order,item,menuItem!.Value,variantId,quantity,notes,ids,ct) is { } snapshotError) return new(409,Error:snapshotError);
            if(expectedLineTotal.HasValue){
                await using var total=Sql("SELECT i.quantity*(i.unit_price+coalesce((SELECT sum(m.unit_price) FROM public.restaurant_order_item_modifiers m WHERE m.order_item_id=i.id AND m.tenant_id=i.tenant_id AND m.outlet_id=i.outlet_id),0)) FROM public.restaurant_order_items i WHERE i.id=@item AND i.order_id=@order AND i.tenant_id=@tenant AND i.outlet_id=@outlet");
                if(await total.ExecuteScalarAsync(ct) is not decimal actual||actual!=expectedLineTotal.Value)return new(409,Error:"Menu price changed. Refresh workspace and review the current price before adding or customizing items.");
            }
        } else {
            // Quantity and notes retain snapshots; removal deletes scoped child snapshots first.
            if(action==OrderItemAction.Remove){
                await using var children=Sql("DELETE FROM public.restaurant_order_item_modifiers m USING public.restaurant_order_items i WHERE m.order_item_id=i.id AND m.tenant_id=i.tenant_id AND m.outlet_id=i.outlet_id AND i.id=@item AND i.order_id=@order AND i.tenant_id=@tenant AND i.outlet_id=@outlet");
                await children.ExecuteNonQueryAsync(ct);
            }
            var predicate=" WHERE id=@item AND order_id=@order AND tenant_id=@tenant AND outlet_id=@outlet";
            await using var change=Sql((action==OrderItemAction.Remove?"DELETE FROM public.restaurant_order_items":"UPDATE public.restaurant_order_items SET quantity=@quantity,notes=@notes")+predicate);
            if(action==OrderItemAction.Update){
                change.Parameters.AddWithValue("quantity",quantity);
                change.Parameters.AddWithValue("notes",NpgsqlTypes.NpgsqlDbType.Text,(object?)notes??DBNull.Value);
            }
            if(await change.ExecuteNonQueryAsync(ct)!=1) return new(404,Error:"Editable order item not found.");
        }
        // A transaction can start before the draft exists and then wait for the outlet lock.
        await using(var update=Sql("""
            WITH changed AS (
                UPDATE public.restaurant_orders SET version=version+1,updated_at=GREATEST(updated_at,clock_timestamp())
                WHERE id=@order AND tenant_id=@tenant AND outlet_id=@outlet AND version=@version AND status='draft'
                RETURNING version,updated_at
            )
            INSERT INTO public.restaurant_order_events(order_id,tenant_id,outlet_id,version,event_type,actor_id,occurred_at)
            SELECT @order,@tenant,@outlet,version,'edited',@actor,updated_at FROM changed
            """)){
            update.Parameters.AddWithValue("version",version);
            update.Parameters.AddWithValue("actor",actor);
            if(await update.ExecuteNonQueryAsync(ct)!=1) return new(409,Error:"Version conflict.");
        }
        return new(200,await Details(c,tx,tenant,outlet,header with {Version=version+1},ct));
    }
    /// <summary>Snapshots one priced line and its modifiers from the current catalog. Returns an error message when the item, variant or selection is not orderable.</summary>
    private async Task<string?> InsertLineSnapshotAsync(NpgsqlConnection c,NpgsqlTransaction tx,Guid tenant,Guid outlet,Guid order,Guid item,Guid menuItem,Guid? variantId,int quantity,string? notes,Guid[] ids,CancellationToken ct,decimal? openPrice=null)
    {
        var extras=await MenuExtrasSql.ForAsync(c,tx,ct);
        var (insertCommand,snapshotCommand)=LineSnapshotCommands(c,tx,extras,tenant,outlet,order,item,menuItem,variantId,quantity,notes,ids,openPrice);
        await using var insert=insertCommand;
        await using var snapshot=snapshotCommand;
        if(await insert.ExecuteNonQueryAsync(ct)!=1){
            await using var open=Scoped(c,tx,tenant,outlet,$"SELECT 1 FROM public.menu_items m WHERE m.id=@menu AND m.tenant_id=@tenant AND {IsOpenPriceSql}");
            open.Parameters.AddWithValue("menu",menuItem);
            return await open.ExecuteScalarAsync(ct) is null?await WhyUnavailableAsync(c,tx,extras,tenant,outlet,menuItem,ct):OpenPriceLine;
        }
        if((bool)(await snapshot.ExecuteScalarAsync(ct))! == false) return InvalidModifiers;
        return null;
    }

    /// <summary>Names a dish that is outside its serving times, or a combo with a sold out part. Any other reason gets the general message.</summary>
    private async Task<string> WhyUnavailableAsync(NpgsqlConnection c,NpgsqlTransaction tx,MenuExtrasSql extras,Guid tenant,Guid outlet,Guid menuItem,CancellationToken ct)
    {
        await using var why=Scoped(c,tx,tenant,outlet,EffectiveSql($"SELECT m.name,{extras.ServedNow},{extras.ComboComplete} FROM public.menu_items m WHERE m.id=@menu AND m.tenant_id=@tenant"));
        why.Parameters.AddWithValue("menu",menuItem);
        await using var rd=await why.ExecuteReaderAsync(ct);
        if(!await rd.ReadAsync(ct)) return UnavailableLine;
        if(!rd.GetBoolean(1)) return $"{rd.GetString(0)} is not served at this time.";
        return rd.GetBoolean(2)?UnavailableLine:$"Part of the combo {rd.GetString(0)} is sold out.";
    }

    private const string UnavailableLine="Menu item or variant unavailable or invalid.";
    private const string OpenPriceLine="This dish has an open price. Add it from the table ticket so the price can be entered.";
    /// <summary>Whether menu item m is an open price dish. to_jsonb reads the column by name, so a database without the open price update answers false.</summary>
    private const string IsOpenPriceSql="coalesce((to_jsonb(m)->>'is_open_price')::boolean,false)";
    private const string InvalidModifiers="Invalid modifier selection.";

    /// <summary>
    /// Snapshots several lines with one round trip: each line's insert and modifier snapshot go out in one batch, in line order.
    /// The answer is the first problem in that order, as if the lines were saved one by one.
    /// </summary>
    private async Task<string?> InsertLineSnapshotsAsync(NpgsqlConnection c,NpgsqlTransaction tx,Guid tenant,Guid outlet,Guid order,IReadOnlyList<SendRoundLine> lines,CancellationToken ct)
    {
        var extras=await MenuExtrasSql.ForAsync(c,tx,ct);
        await using var batch=new NpgsqlBatch(c,tx);
        if(lines.Any(SendRoundRules.IsOpenItem)){
            foreach(var line in lines){
                if(SendRoundRules.IsOpenItem(line)){
                    if(await InsertOpenItemAsync(c,tx,tenant,outlet,order,line,ct) is { } openError) return openError;
                    continue;
                }
                if(await InsertLineSnapshotAsync(c,tx,tenant,outlet,order,line.LineId,line.MenuItemId,line.VariantId,line.Quantity,line.Notes,line.ModifierOptionIds.ToArray(),ct,line.UnitPrice) is { } menuError)
                    return menuError;
            }
            return null;
        }
        foreach(var line in lines){
            var (insert,snapshot)=LineSnapshotCommands(c,tx,extras,tenant,outlet,order,line.LineId,line.MenuItemId,line.VariantId,line.Quantity,line.Notes,line.ModifierOptionIds.ToArray(),line.UnitPrice);
            foreach(var cmd in new[]{insert,snapshot}){
                await using(cmd){
                    var step=new NpgsqlBatchCommand(cmd.CommandText);
                    foreach(NpgsqlParameter parameter in cmd.Parameters) step.Parameters.Add(parameter.Clone());
                    batch.BatchCommands.Add(step);
                }
            }
        }
        // Read every result first so each insert's row count is known, then report the first problem in line order.
        var snapshots=new List<bool>();
        await using(var rd=await batch.ExecuteReaderAsync(ct)){
            do{
                if(rd.FieldCount>0) snapshots.Add(await rd.ReadAsync(ct) && rd.GetBoolean(0));
            }while(await rd.NextResultAsync(ct));
        }
        if(snapshots.Count!=lines.Count) throw new InvalidOperationException("Line snapshot results missing.");
        for(var i=0;i<lines.Count;i++){
            if(batch.BatchCommands[2*i].RecordsAffected!=1) return await WhyUnavailableAsync(c,tx,extras,tenant,outlet,lines[i].MenuItemId,ct);
            if(!snapshots[i]) return InvalidModifiers;
        }
        return null;
    }

    private (NpgsqlCommand Insert,NpgsqlCommand Snapshot) LineSnapshotCommands(NpgsqlConnection c,NpgsqlTransaction tx,MenuExtrasSql extras,Guid tenant,Guid outlet,Guid order,Guid item,Guid menuItem,Guid? variantId,int quantity,string? notes,Guid[] ids,decimal? openPrice=null)
    {
        NpgsqlCommand Sql(string sql){
            var cmd=Scoped(c,tx,tenant,outlet,EffectiveSql(sql));
            cmd.Parameters.AddWithValue("order",order);cmd.Parameters.AddWithValue("item",item);
            return cmd;
        }
        // Variant price is absolute; base-item outlet overrides do not override variant prices. A price for the table's area comes before both.
        // Takeaway and delivery have no area; their own prices come before the usual one.
        // An open price dish is saved only with the price staff typed; any other dish only ever gets its menu price.
        var insert=Sql($"""
            INSERT INTO public.restaurant_order_items(id,order_id,tenant_id,outlet_id,menu_item_id,variant_id,item_name,variant_name,tax_category,unit_price,quantity,notes)
            SELECT @item,@order,@tenant,@outlet,m.id,v.id,m.name,v.name,m.tax_category,CASE WHEN {IsOpenPriceSql} THEN @open_price ELSE coalesce({extras.AreaPrice(MenuExtrasSql.AreaOfOrder,"v.id")},{extras.OrderPrice(MenuExtrasSql.OrderTypeOfOrder,"v.id","coalesce(v.price,o.price_override,m.base_price)",$"coalesce({MenuExtrasSql.ListedSizePrice("v.id")},m.base_price)")}) END,@quantity,@notes
            FROM public.menu_items m JOIN public.menu_categories k ON k.id=m.category_id AND k.tenant_id=m.tenant_id
            LEFT JOIN public.outlet_menu_items o ON o.menu_item_id=m.id AND o.tenant_id=@tenant AND o.outlet_id=@outlet
            LEFT JOIN public.menu_item_variants v ON v.id=@variant AND v.menu_item_id=m.id AND v.tenant_id=m.tenant_id
            WHERE m.id=@menu AND m.tenant_id=@tenant AND m.archived_at IS NULL AND m.is_available
              AND k.is_active AND k.archived_at IS NULL AND coalesce(o.is_enabled,true) AND coalesce(o.is_available,true)
              AND char_length(btrim(m.name)) BETWEEN 1 AND 200
              AND ((@variant IS NULL AND NOT EXISTS(SELECT 1 FROM public.menu_item_variants x WHERE x.menu_item_id=m.id))
                OR (v.id IS NOT NULL AND v.is_available AND char_length(btrim(v.name))>0))
              AND (NOT {IsOpenPriceSql} OR @open_price>0) AND {extras.OnSale}
            """);
        insert.Parameters.AddWithValue("menu",menuItem);
        insert.Parameters.AddWithValue("variant",NpgsqlTypes.NpgsqlDbType.Uuid,(object?)variantId??DBNull.Value);
        insert.Parameters.AddWithValue("quantity",quantity);
        insert.Parameters.AddWithValue("open_price",NpgsqlTypes.NpgsqlDbType.Numeric,(object?)openPrice??DBNull.Value);
        insert.Parameters.AddWithValue("notes",NpgsqlTypes.NpgsqlDbType.Text,(object?)notes??DBNull.Value);
        // Validate group counts and selected options in the same statement that snapshots them.
        // Modifiers are only saved for a line whose insert landed (in a batch the snapshot runs even when it did not).
        var snapshot=Sql($"""
            WITH groups AS (
                SELECT id,name,min_selections,max_selections FROM public.modifier_groups
                WHERE tenant_id=@tenant AND menu_item_id=@menu
            ), selected AS (
                SELECT x.id,x.name,x.price,g.id AS group_id,g.name AS group_name
                FROM public.modifier_options x JOIN groups g ON g.id=x.modifier_group_id
                WHERE x.tenant_id=@tenant AND x.id=ANY(@ids) AND x.is_available
                  AND btrim(x.name)<>'' AND btrim(g.name)<>''
            ), valid AS (
                SELECT (SELECT count(*) FROM selected)=cardinality(@ids)
                AND NOT EXISTS(SELECT 1 FROM groups g WHERE
                    (SELECT count(*) FROM selected s WHERE s.group_id=g.id) NOT BETWEEN g.min_selections AND g.max_selections) AS ok
            ), saved AS (
                INSERT INTO public.restaurant_order_item_modifiers(order_item_id,tenant_id,outlet_id,modifier_option_id,group_name,option_name,unit_price)
                SELECT @item,@tenant,@outlet,s.id,s.group_name,s.name,s.price FROM selected s CROSS JOIN valid WHERE valid.ok
                  AND EXISTS(SELECT 1 FROM public.restaurant_order_items li WHERE li.id=@item AND li.order_id=@order AND li.tenant_id=@tenant AND li.outlet_id=@outlet)
                RETURNING id
            ), packed AS (
                INSERT INTO public.restaurant_order_item_modifiers(order_item_id,tenant_id,outlet_id,modifier_option_id,group_name,option_name,unit_price)
                SELECT @item,@tenant,@outlet,m.id,'{MenuExtrasSql.PackingGroup}','{MenuExtrasSql.PackingName}',{MenuExtrasSql.PackingCharge}
                FROM public.menu_items m CROSS JOIN valid
                WHERE valid.ok AND m.id=@menu AND m.tenant_id=@tenant AND {MenuExtrasSql.PackingCharge}>0 AND {MenuExtrasSql.PackedOrder}
                  AND EXISTS(SELECT 1 FROM public.restaurant_order_items li WHERE li.id=@item AND li.order_id=@order AND li.tenant_id=@tenant AND li.outlet_id=@outlet)
            )
            SELECT ok AND (SELECT count(*) FROM saved)=cardinality(@ids) FROM valid
            """);
        snapshot.Parameters.AddWithValue("menu",menuItem);
        snapshot.Parameters.AddWithValue("ids",ids);
        return (insert,snapshot);
    }

    /// <summary>Saves a one-off item with the name, price and station staff typed. Tax uses the default food category.</summary>
    private async Task<string?> InsertOpenItemAsync(NpgsqlConnection c,NpgsqlTransaction tx,Guid tenant,Guid outlet,Guid order,SendRoundLine line,CancellationToken ct)
    {
        await using var insert=Scoped(c,tx,tenant,outlet,"""
            INSERT INTO public.restaurant_order_items(id,order_id,tenant_id,outlet_id,menu_item_id,variant_id,item_name,variant_name,tax_category,unit_price,quantity,notes,is_open_item,station_id)
            SELECT @item,@order,@tenant,@outlet,NULL,NULL,btrim(@name),NULL,'food',@price,@quantity,@notes,true,@station
            WHERE EXISTS(
                SELECT 1 FROM public.kitchen_stations s
                WHERE s.id=@station AND s.tenant_id=@tenant AND (s.outlet_id=@outlet OR s.outlet_id IS NULL) AND s.is_active)
              AND char_length(btrim(@name)) BETWEEN 1 AND 200 AND @price>0
            """);
        insert.Parameters.AddWithValue("order",order);
        insert.Parameters.AddWithValue("item",line.LineId);
        insert.Parameters.AddWithValue("name",line.OpenItemName!.Trim());
        insert.Parameters.AddWithValue("price",line.UnitPrice!.Value);
        insert.Parameters.AddWithValue("quantity",line.Quantity);
        insert.Parameters.AddWithValue("notes",NpgsqlTypes.NpgsqlDbType.Text,(object?)line.Notes??DBNull.Value);
        insert.Parameters.AddWithValue("station",line.StationId!.Value);
        return await insert.ExecuteNonQueryAsync(ct)==1?null:"That kitchen station is not available for this outlet.";
    }
    private async Task<OrderDataResult> Data(Guid tenant,Guid outlet,Guid actor,bool write,Func<NpgsqlConnection,NpgsqlTransaction,Task<OrderDataResult>> work,CancellationToken ct){
        // Reads take a repeatable-read snapshot, then lock the tenant row. A concurrent tenant update
        // makes that lock fail with a serialization error. The read changed nothing, so try it again.
        for(var attempt=0;;attempt++){
            try{
                await using var c=new NpgsqlConnection(configuration.GetConnectionString("DefaultConnection")??throw new InvalidOperationException("Missing database connection"));
                await c.OpenAsync(ct);
                await using var tx=await c.BeginTransactionAsync(write?System.Data.IsolationLevel.ReadCommitted:System.Data.IsolationLevel.RepeatableRead,ct);
                await LiveDiningRepository.Authorize(c,tx,tenant,outlet,actor,write ? Permissions.OrdersUpdate : Permissions.OrdersRead,ct);
                if(write) await CatalogTransactionLock.AcquireWithOutlet(c,tx,tenant,outlet,ct);
                var result=await work(c,tx);
                if(result.StatusCode==200) await tx.CommitAsync(ct);
                return result;
            }catch(PostgresException e) when(e.SqlState is PostgresErrorCodes.UndefinedTable or PostgresErrorCodes.UndefinedColumn){return new(503,Error:"Order schema unavailable.");}
             catch(PostgresException e) when(e.SqlState==PostgresErrorCodes.UniqueViolation || e.SqlState==PostgresErrorCodes.DeadlockDetected || e.SqlState==PostgresErrorCodes.SerializationFailure){
                if(!write && attempt<4 && e.SqlState!=PostgresErrorCodes.UniqueViolation){
                    await Task.Delay(15*(attempt+1),ct);
                    continue;
                }
                return new(409,Error:"Concurrent order conflict.");
            }
        }
    }
    private static NpgsqlCommand Scoped(NpgsqlConnection c,NpgsqlTransaction tx,Guid tenant,Guid outlet,string sql){
        var cmd=new NpgsqlCommand(sql,c,tx);cmd.Parameters.AddWithValue("tenant",tenant);cmd.Parameters.AddWithValue("outlet",outlet);return cmd;
    }
    private static OrderHeader Header(NpgsqlDataReader rd)=>new(rd.GetGuid(0),rd.GetGuid(1),rd.GetString(2),rd.GetString(3),rd.GetInt64(4));
    private static async Task<OrderHeader?> LoadHeader(NpgsqlConnection c,NpgsqlTransaction tx,Guid tenant,Guid outlet,Guid order,bool write,CancellationToken ct){
        await using var cmd=Scoped(c,tx,tenant,outlet,"SELECT id,session_id,status,currency,version FROM public.restaurant_orders WHERE id=@order AND tenant_id=@tenant AND outlet_id=@outlet"+(write?" FOR UPDATE":""));
        cmd.Parameters.AddWithValue("order",order);
        await using var rd=await cmd.ExecuteReaderAsync(ct);return await rd.ReadAsync(ct)?Header(rd):null;
    }
    private static async Task<OrderDetails> Details(NpgsqlConnection c,NpgsqlTransaction tx,Guid tenant,Guid outlet,OrderHeader header,CancellationToken ct){
        var lines=new Dictionary<Guid,OrderLine>();var modifiers=new Dictionary<Guid,List<OrderModifier>>();
        await using(var cmd=Scoped(c,tx,tenant,outlet,"SELECT id,menu_item_id,variant_id,item_name,variant_name,tax_category,unit_price,quantity,notes FROM public.restaurant_order_items WHERE order_id=@order AND tenant_id=@tenant AND outlet_id=@outlet AND voided_at IS NULL ORDER BY id")){
            cmd.Parameters.AddWithValue("order",header.Id);
            await using var rd=await cmd.ExecuteReaderAsync(ct);
            while(await rd.ReadAsync(ct)){
                var id=rd.GetGuid(0);var list=new List<OrderModifier>();modifiers.Add(id,list);
                lines.Add(id,new(id,rd.IsDBNull(1)?Guid.Empty:rd.GetGuid(1),rd.IsDBNull(2)?null:rd.GetGuid(2),rd.GetString(3),rd.IsDBNull(4)?null:rd.GetString(4),rd.GetString(5),rd.GetDecimal(6),rd.GetInt32(7),rd.IsDBNull(8)?null:rd.GetString(8),list));
            }
        }
        await using(var cmd=Scoped(c,tx,tenant,outlet,"SELECT m.order_item_id,m.id,m.group_name,m.option_name,m.unit_price,m.modifier_option_id FROM public.restaurant_order_item_modifiers m JOIN public.restaurant_order_items i ON i.id=m.order_item_id AND i.tenant_id=m.tenant_id AND i.outlet_id=m.outlet_id WHERE i.order_id=@order AND i.tenant_id=@tenant AND i.outlet_id=@outlet AND i.voided_at IS NULL ORDER BY m.id")){
            cmd.Parameters.AddWithValue("order",header.Id);
            await using var rd=await cmd.ExecuteReaderAsync(ct);
            while(await rd.ReadAsync(ct)) modifiers[rd.GetGuid(0)].Add(new(rd.GetGuid(1),rd.GetString(2),rd.GetString(3),rd.GetDecimal(4),rd.GetGuid(5)));
        }
        return new(header,lines.Values.ToArray());
    }
}
