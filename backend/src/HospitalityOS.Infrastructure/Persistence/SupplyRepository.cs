using System.Text.Json;
using HospitalityOS.Application.Abstractions.Inventory;
using HospitalityOS.Domain.Constants;
using Microsoft.Extensions.Configuration;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed class SupplyRepository(IConfiguration config) : ISupplyRepository
{
    private NpgsqlConnection Connect() => new(config.GetConnectionString("DefaultConnection")
        ?? throw new InvalidOperationException("Missing database connection"));

    private static NpgsqlCommand Query(NpgsqlTransaction tx, SupplyScope s, string sql,
        params (string Name, object Value)[] args)
    {
        var cmd = new NpgsqlCommand(sql, tx.Connection!, tx);
        cmd.Parameters.AddWithValue("tenant", s.TenantId);
        cmd.Parameters.AddWithValue("outlet", s.OutletId);
        cmd.Parameters.AddWithValue("actor", s.ActorId);
        foreach (var (name, value) in args) cmd.Parameters.AddWithValue(name, value);
        return cmd;
    }

    public async Task<List<PurchaseOrder>> List(SupplyScope s, bool history, int offset, CancellationToken ct)
    {
        await using var db = Connect();
        await db.OpenAsync(ct);
        await using var tx = await db.BeginTransactionAsync(ct);
        await LiveDiningRepository.Authorize(db, tx, s.TenantId, s.OutletId, s.ActorId, Permissions.InventoryRead, ct);
        await using var cmd = Query(tx, s, """
            WITH page AS (
              SELECT * FROM public.inventory_purchase_orders
              WHERE tenant_id=@tenant AND outlet_id=@outlet AND (status IN ('received','cancelled'))=@history
              ORDER BY created_at DESC,id LIMIT 25 OFFSET @offset
            )
            SELECT p.id,p.number,p.supplier_name,p.status,p.created_at,l.item_id,l.item_name,l.unit,
                   l.quantity,l.received,l.unit_cost
            FROM page p JOIN public.inventory_purchase_lines l
              ON l.tenant_id=p.tenant_id AND l.outlet_id=p.outlet_id AND l.order_id=p.id
            ORDER BY p.created_at DESC,p.id,l.item_name
            """, ("history", history), ("offset", offset));
        var orders = new List<PurchaseOrder>();
        await using (var rd = await cmd.ExecuteReaderAsync(ct))
        {
            while (await rd.ReadAsync(ct))
            {
                if (orders.Count == 0 || orders[^1].Id != rd.GetGuid(0))
                    orders.Add(new(rd.GetGuid(0), rd.GetInt64(1), rd.GetString(2), rd.GetString(3), rd.GetDateTime(4), []));
                orders[^1].Lines.Add(new(rd.GetGuid(5), rd.GetString(6), rd.GetString(7),
                    rd.GetDecimal(8), rd.GetDecimal(9), rd.GetDecimal(10)));
            }
        }
        await tx.CommitAsync(ct);
        return orders;
    }

    public async Task Apply(SupplyScope s, SupplyRequest r, CancellationToken ct)
    {
        await using var db = Connect();
        await db.OpenAsync(ct);
        await using var tx = await db.BeginTransactionAsync(ct);
        await LiveDiningRepository.Authorize(db, tx, s.TenantId, s.OutletId, s.ActorId, Permissions.InventoryManage, ct);
        if (r.Action == "transfer")
            await LiveDiningRepository.Authorize(db, tx, s.TenantId, r.DestinationId!.Value, s.ActorId, Permissions.InventoryManage, ct);

        // A retry waits for the original transaction and can only replay the identical command.
        var json = JsonSerializer.Serialize(r);
        await using var reserve = Query(tx, s, """
            INSERT INTO public.inventory_supply_operations(tenant_id,outlet_id,operation_id,actor_id,payload)
            VALUES (@tenant,@outlet,@op,@actor,CAST(@payload AS jsonb)) ON CONFLICT DO NOTHING
            """, ("op",r.OperationId), ("payload",json));
        if (await reserve.ExecuteNonQueryAsync(ct) == 0)
        {
            await using var replay = Query(tx, s, """
                SELECT 1 FROM public.inventory_supply_operations WHERE tenant_id=@tenant AND outlet_id=@outlet
                AND operation_id=@op AND actor_id=@actor AND payload=CAST(@payload AS jsonb)
                """, ("op",r.OperationId), ("payload",json));
            if (await replay.ExecuteScalarAsync(ct) is null) throw new SupplyConflict("Operation reference already used.");
            return;
        }
        switch (r.Action)
        {
            case "order": await Order(tx,s,r,ct); break;
            case "cancel":
                await using (var cancel = Query(tx,s,"""
                    UPDATE public.inventory_purchase_orders SET status='cancelled',updated_at=now()
                    WHERE tenant_id=@tenant AND outlet_id=@outlet AND id=@id AND status='ordered'
                    """, ("id",r.OrderId!.Value)))
                    if (await cancel.ExecuteNonQueryAsync(ct) != 1) throw new SupplyConflict("Only unreceived orders can be cancelled.");
                break;
            case "receive": await Receive(tx,s,r,ct); break;
            case "transfer": await Transfer(tx,s,r,ct); break;
            default: throw new SupplyConflict("Unsupported inventory action.");
        }
        await tx.CommitAsync(ct);
    }

    private static async Task Order(NpgsqlTransaction tx, SupplyScope s, SupplyRequest r, CancellationToken ct)
    {
        await using var create = Query(tx,s,"""
            INSERT INTO public.inventory_purchase_orders(tenant_id,outlet_id,supplier_id,supplier_name,created_by)
            SELECT @tenant,@outlet,id,name,@actor FROM public.inventory_suppliers
            WHERE tenant_id=@tenant AND id=@supplier AND is_active RETURNING id
            """, ("supplier",r.SupplierId!.Value));
        if (await create.ExecuteScalarAsync(ct) is not Guid id) throw new SupplyConflict("Select an active supplier.");
        foreach (var line in r.Lines!)
        {
            await using var insert = Query(tx,s,"""
                INSERT INTO public.inventory_purchase_lines(tenant_id,outlet_id,order_id,item_id,item_name,unit,quantity,unit_cost)
                SELECT @tenant,@outlet,@id,id,name,base_unit,@qty,@cost FROM public.inventory_items
                WHERE tenant_id=@tenant AND id=@item AND is_active
                """, ("id",id), ("qty",line.Quantity), ("cost",line.UnitCost), ("item",line.ItemId));
            if (await insert.ExecuteNonQueryAsync(ct) != 1) throw new SupplyConflict("An ingredient is no longer active.");
        }
    }

    private static async Task Receive(NpgsqlTransaction tx, SupplyScope s, SupplyRequest r, CancellationToken ct)
    {
        var order = r.OrderId!.Value;
        await using var guard = Query(tx,s,"""
            SELECT id FROM public.inventory_purchase_orders WHERE tenant_id=@tenant AND outlet_id=@outlet
              AND id=@id AND status IN ('ordered','partial') FOR UPDATE
            """, ("id",order));
        if (await guard.ExecuteScalarAsync(ct) is null) throw new SupplyConflict("Order is no longer open.");
        await using var line = Query(tx,s,"""
            UPDATE public.inventory_purchase_lines l SET received=received+@qty
            FROM public.inventory_items i WHERE l.tenant_id=@tenant AND l.outlet_id=@outlet AND l.order_id=@id
            AND l.item_id=@item AND l.received+@qty<=l.quantity AND i.id=l.item_id
            AND i.tenant_id=l.tenant_id AND i.base_unit=l.unit AND i.is_active RETURNING l.unit_cost
            """, ("qty",r.Quantity), ("id",order), ("item",r.ItemId!.Value));
        if (await line.ExecuteScalarAsync(ct) is not decimal cost)
            throw new SupplyConflict("Check the outstanding quantity and ingredient unit.");
        await EnsureBalance(tx,s,r.ItemId.Value,ct);
        await Move(tx,s,r,r.Quantity,cost,"grn_receipt",order,ct);
        await using var update = Query(tx,s,"""
            UPDATE public.inventory_purchase_orders SET updated_at=now(),status=CASE WHEN EXISTS(
              SELECT 1 FROM public.inventory_purchase_lines WHERE tenant_id=@tenant AND outlet_id=@outlet
                AND order_id=@id AND received<quantity) THEN 'partial' ELSE 'received' END
            WHERE tenant_id=@tenant AND outlet_id=@outlet AND id=@id
            """, ("id",order));
        await update.ExecuteNonQueryAsync(ct);
    }

    private static async Task EnsureBalance(NpgsqlTransaction tx, SupplyScope s, Guid item, CancellationToken ct)
    {
        await using var cmd = Query(tx,s,"""
            INSERT INTO public.outlet_inventory_balances(tenant_id,outlet_id,inventory_item_id)
            VALUES (@tenant,@outlet,@item) ON CONFLICT (outlet_id,inventory_item_id) DO NOTHING
            """, ("item",item));
        await cmd.ExecuteNonQueryAsync(ct);
    }

    private static async Task Transfer(NpgsqlTransaction tx, SupplyScope s, SupplyRequest r, CancellationToken ct)
    {
        var destination = s with { OutletId = r.DestinationId!.Value };
        var item = r.ItemId!.Value;
        await EnsureBalance(tx,destination,item,ct);
        // Both directions take row locks in the same order.
        await using var cmd = Query(tx,s,"""
            SELECT b.outlet_id,b.avg_unit_cost FROM public.outlet_inventory_balances b
            JOIN public.inventory_items i ON i.tenant_id=b.tenant_id AND i.id=b.inventory_item_id AND i.is_active
            WHERE b.tenant_id=@tenant AND b.inventory_item_id=@item AND b.outlet_id IN (@outlet,@destination)
            ORDER BY b.outlet_id FOR UPDATE OF b
            """, ("item",item), ("destination",destination.OutletId));
        decimal? cost = null;
        await using (var rd = await cmd.ExecuteReaderAsync(ct))
            while (await rd.ReadAsync(ct))
                if (rd.GetGuid(0)==s.OutletId) cost = rd.GetDecimal(1);
        if (cost is null) throw new SupplyConflict("No active stock at the source outlet.");
        await Move(tx,s,r,-r.Quantity,cost.Value,"transfer_out",r.OperationId,ct);
        await Move(tx,destination,r,r.Quantity,cost.Value,"transfer_in",r.OperationId,ct);
    }

    private static async Task Move(NpgsqlTransaction tx, SupplyScope s, SupplyRequest r, decimal delta,
        decimal cost, string type, Guid reference, CancellationToken ct)
    {
        await using var cmd = Query(tx,s,"""
            WITH changed AS (
              UPDATE public.outlet_inventory_balances SET
                avg_unit_cost=CASE WHEN @delta>0 THEN
                  round((quantity_on_hand*avg_unit_cost+@delta*@cost)/(quantity_on_hand+@delta),2)
                  ELSE avg_unit_cost END,
                quantity_on_hand=quantity_on_hand+@delta,version=version+1,updated_at=now(),
                last_restocked_at=CASE WHEN @delta>0 THEN now() ELSE last_restocked_at END
              WHERE tenant_id=@tenant AND outlet_id=@outlet AND inventory_item_id=@item
                AND quantity_on_hand+@delta BETWEEN 0 AND 999999999.999 RETURNING quantity_on_hand
            )
            INSERT INTO public.inventory_movements(tenant_id,outlet_id,inventory_item_id,movement_type,quantity_delta,
              balance_after,unit_cost,reference_type,reference_id,idempotency_key,reason,actor_id)
            SELECT @tenant,@outlet,@item,@kind,@delta,quantity_on_hand,@cost,@source,@reference,@key,@reason,@actor
            FROM changed
            """, ("item",r.ItemId!.Value), ("kind",type), ("delta",delta), ("cost",cost),
            ("source",r.Action=="receive"?"purchase_order":"transfer"), ("reference",reference),
            ("key",$"supply:{s.OutletId}:{r.OperationId}:{type}"), ("reason",r.Reference?.Trim() ?? ""), ("actor",s.ActorId));
        if (await cmd.ExecuteNonQueryAsync(ct) != 1) throw new SupplyConflict("Insufficient stock or balance limit exceeded.");
    }
}
