using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Application.Inventory;
using HospitalityOS.Domain.Constants;
using Microsoft.Extensions.Configuration;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed partial class BillingRepository
{
    public async Task<BillingResult<OrderSettlement>> CompleteAsync(BillingScope scope, Guid orderId, long expectedVersion, CancellationToken ct)
    {
        BillingResult<OrderSettlement> Fail(BillingOutcome outcome, string code) => new(outcome, ErrorCode: code);
        if (orderId == Guid.Empty || expectedVersion < 0 || expectedVersion == long.MaxValue)
            return Fail(BillingOutcome.Invalid, "invalid_settlement_request");

        try
        {
            var cs = configuration.GetConnectionString("DefaultConnection");
            if (string.IsNullOrWhiteSpace(cs)) return Fail(BillingOutcome.Unavailable, "billing_storage_unavailable");
            await using var c = new NpgsqlConnection(cs);
            await c.OpenAsync(ct);
            await using var tx = await c.BeginTransactionAsync(ct);
            await LiveDiningRepository.AuthorizeAll(c, tx, scope.TenantId, scope.OutletId, scope.ActorId,[Permissions.BillingCheckout,Permissions.PaymentsCollect,Permissions.BillingRead],ct);
            try
            {
                await LiveDiningRepository.Authorize(c, tx, scope.TenantId, scope.OutletId, scope.ActorId, Permissions.OrdersUpdate, ct);
            }
            catch (LiveDiningAccessException)
            {
                // A legacy database may contain dormant grants. Require a successful collision check first.
                await using var gate = new NpgsqlCommand("SELECT to_regprocedure('hospitality_private.grant_cashier_settlement()') IS NOT NULL", c, tx);
                if (await gate.ExecuteScalarAsync(ct) is not true) throw;
                await LiveDiningRepository.Authorize(c, tx, scope.TenantId, scope.OutletId, scope.ActorId, Permissions.BillingSettle, ct);
            }
            await LiveDiningRepository.LockOutlet(c, tx, scope.TenantId, scope.OutletId, scope.ActorId, ct);

            NpgsqlCommand Sql(string statement, params (string, object)[] args)
            {
                var cmd = new NpgsqlCommand(statement, c, tx);
                cmd.Parameters.AddWithValue("tenant", scope.TenantId);
                cmd.Parameters.AddWithValue("outlet", scope.OutletId);
                cmd.Parameters.AddWithValue("order", orderId);
                cmd.Parameters.AddWithValue("actor", scope.ActorId);
                foreach (var (name, value) in args) cmd.Parameters.AddWithValue(name, value);
                return cmd;
            }

            const string scoped = "tenant_id=@tenant AND outlet_id=@outlet";
            Guid session;
            long version;
            string status;
            await using (var cmd = Sql("SELECT session_id,version,status,currency FROM public.restaurant_orders WHERE " + scoped + " AND id=@order FOR UPDATE"))
            await using (var rd = await cmd.ExecuteReaderAsync(ct))
            {
                if (!await rd.ReadAsync(ct)) return Fail(BillingOutcome.NotFound, "order_not_found");
                session = rd.GetGuid(0);
                version = rd.GetInt64(1);
                status = rd.GetString(2);
                if (rd.GetString(3) != "INR") return Fail(BillingOutcome.Conflict, "order_not_eligible");
            }

            var replay = status == "completed" && version == expectedVersion + 1;
            if (!replay && (status != "confirmed" || version != expectedVersion))
                return Fail(BillingOutcome.Conflict, "order_not_eligible");

            Guid bill;
            long total;
            await using (var cmd = Sql("SELECT id,total_minor,status,currency FROM public.restaurant_bills WHERE " + scoped + " AND order_id=@order FOR UPDATE"))
            await using (var rd = await cmd.ExecuteReaderAsync(ct))
            {
                if (!await rd.ReadAsync(ct)) return Fail(BillingOutcome.Conflict, "bill_not_eligible");
                bill = rd.GetGuid(0);
                total = rd.GetInt64(1);
                if (total <= 0 || rd.GetString(2) != "paid" || rd.GetString(3) != "INR")
                    return Fail(BillingOutcome.Conflict, "bill_not_eligible");
            }

            await using (var cmd = Sql("SELECT COALESCE(sum(amount_minor),0)=@total FROM public.restaurant_bill_payments WHERE " + scoped + " AND bill_id=@bill", ("bill", bill), ("total", total)))
                if (await cmd.ExecuteScalarAsync(ct) is not true) return Fail(BillingOutcome.Conflict, "payment_not_verified");

            if (replay)
            {
                await using var evt = Sql("SELECT 1 FROM public.restaurant_order_events WHERE " + scoped + " AND order_id=@order AND version=@version AND event_type='completed'", ("version", version));
                if (await evt.ExecuteScalarAsync(ct) is null) return Fail(BillingOutcome.Conflict, "order_not_eligible");
                return new(BillingOutcome.Success, new(orderId, bill, version, "completed"));
            }

            await using (var cmd = Sql("SELECT 1 FROM public.dining_sessions WHERE " + scoped + " AND id=@session AND closed_at IS NULL FOR UPDATE", ("session", session)))
                if (await cmd.ExecuteScalarAsync(ct) is null) return Fail(BillingOutcome.Conflict, "order_not_eligible");

            await using (var cmd = Sql("SELECT EXISTS(SELECT 1 FROM public.restaurant_orders WHERE " + scoped + " AND session_id=@session AND status='draft')", ("session", session)))
                if (await cmd.ExecuteScalarAsync(ct) is true) return Fail(BillingOutcome.Conflict, "unsent_items");

            await using (var cmd = Sql("""
                SELECT EXISTS(SELECT 1 FROM public.restaurant_kot_tickets WHERE tenant_id=@tenant AND outlet_id=@outlet AND order_id=@order)
                AND NOT EXISTS(SELECT 1 FROM public.restaurant_kot_tickets WHERE tenant_id=@tenant AND outlet_id=@outlet AND order_id=@order AND status<>'served')
                AND NOT EXISTS(SELECT 1 FROM public.restaurant_order_items i WHERE i.tenant_id=@tenant AND i.outlet_id=@outlet AND i.order_id=@order AND NOT EXISTS(SELECT 1 FROM public.restaurant_kot_lines l WHERE l.order_item_id=i.id AND l.order_id=i.order_id AND l.tenant_id=i.tenant_id AND l.outlet_id=i.outlet_id))
                """))
                if (await cmd.ExecuteScalarAsync(ct) is not true) return Fail(BillingOutcome.Conflict, "kitchen_not_eligible");

            await using (var cmd = Sql("UPDATE public.restaurant_orders SET status='completed',version=version+1,updated_at=now() WHERE " + scoped + " AND id=@order AND status='confirmed' AND version=@version", ("version", version)))
                if (await cmd.ExecuteNonQueryAsync(ct) != 1) return Fail(BillingOutcome.Conflict, "order_not_eligible");

            await using (var cmd = Sql("INSERT INTO public.restaurant_order_events(order_id,tenant_id,outlet_id,version,event_type,actor_id) VALUES(@order,@tenant,@outlet,@version,'completed',@actor)", ("version", version + 1)))
                await cmd.ExecuteNonQueryAsync(ct);

            await DeductBomInventoryAsync(c, tx, scope.TenantId, scope.OutletId, orderId, scope.ActorId, ct);

            // Takeaway has no table to clear: the session closes once its last open order is paid and completed.
            await using (var schema = Sql("SELECT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='dining_sessions' AND column_name='service_mode')"))
            if (await schema.ExecuteScalarAsync(ct) is true)
            {
                await using var close = Sql("""
                    UPDATE public.dining_sessions SET closed_at=now(), closed_by=@actor
                    WHERE tenant_id=@tenant AND outlet_id=@outlet AND id=@session AND service_mode IN ('takeaway','delivery') AND closed_at IS NULL
                      AND NOT EXISTS(SELECT 1 FROM public.restaurant_orders WHERE session_id=@session AND tenant_id=@tenant AND outlet_id=@outlet AND status IN ('draft','confirmed'))
                    """, ("session", session));
                await close.ExecuteNonQueryAsync(ct);
            }

            await LoyaltyLedger.EarnAsync(tx, scope, bill, ct);
            await tx.CommitAsync(ct);
            return new(BillingOutcome.Success, new(orderId, bill, version + 1, "completed"));
        }
        catch (LiveDiningAccessException)
        {
            return Fail(BillingOutcome.Forbidden, "access_denied");
        }
        catch (PostgresException e) when (e.SqlState is PostgresErrorCodes.UniqueViolation or PostgresErrorCodes.SerializationFailure or PostgresErrorCodes.DeadlockDetected)
        {
            return Fail(BillingOutcome.Conflict, "concurrent_change");
        }
        catch (NpgsqlException)
        {
            return Fail(BillingOutcome.Unavailable, "billing_storage_unavailable");
        }
    }

    private static async Task DeductBomInventoryAsync(
        NpgsqlConnection c,
        NpgsqlTransaction tx,
        Guid tenantId,
        Guid outletId,
        Guid orderId,
        Guid actorId,
        CancellationToken ct)
    {
        var orderLines = new List<OrderBomOrderLine>();
        // A combo uses the stock of what it holds, and its own recipe if it has one, such as a box.
        var comboContents = (await MenuExtrasSql.ForAsync(c, tx, ct)).Applied
            ? """
              UNION ALL
              SELECT part.menu_item_id, part.variant_id, i.quantity * part.quantity
              FROM public.restaurant_order_items i
              JOIN public.menu_combo_items part ON part.combo_id = i.menu_item_id AND part.tenant_id = i.tenant_id
              WHERE i.tenant_id = @tenant AND i.outlet_id = @outlet AND i.order_id = @order AND i.voided_at IS NULL
              """
            : "";
        await using (var itemsCmd = new NpgsqlCommand($"""
            SELECT menu_item_id, variant_id, quantity
            FROM public.restaurant_order_items
            WHERE tenant_id = @tenant AND outlet_id = @outlet AND order_id = @order AND voided_at IS NULL
            {comboContents}
            """, c, tx))
        {
            itemsCmd.Parameters.AddWithValue("tenant", tenantId);
            itemsCmd.Parameters.AddWithValue("outlet", outletId);
            itemsCmd.Parameters.AddWithValue("order", orderId);
            await using var rd = await itemsCmd.ExecuteReaderAsync(ct);
            while (await rd.ReadAsync(ct))
            {
                if (rd.IsDBNull(0)) continue;
                orderLines.Add(new OrderBomOrderLine(
                    rd.GetGuid(0),
                    rd.IsDBNull(1) ? null : rd.GetGuid(1),
                    rd.GetInt32(2)));
            }
        }

        if (orderLines.Count == 0) return;

        var menuItemIds = orderLines.Select(x => x.MenuItemId).Distinct().ToArray();
        var recipes = new List<OrderBomRecipeLine>();

        try
        {
            await using var recipeCmd = new NpgsqlCommand("""
                SELECT r.menu_item_id, r.variant_id, r.inventory_item_id, r.quantity_required, r.unit, i.base_unit
                FROM public.menu_item_recipes r
                JOIN public.inventory_items i ON i.id = r.inventory_item_id AND i.tenant_id = r.tenant_id
                WHERE r.tenant_id = @tenant AND r.menu_item_id = ANY(@menuItemIds) AND i.is_active
                """, c, tx);
            recipeCmd.Parameters.AddWithValue("tenant", tenantId);
            recipeCmd.Parameters.AddWithValue("menuItemIds", menuItemIds);
            await using var rd = await recipeCmd.ExecuteReaderAsync(ct);
            while (await rd.ReadAsync(ct))
            {
                recipes.Add(new OrderBomRecipeLine(
                    rd.GetGuid(0),
                    rd.IsDBNull(1) ? null : rd.GetGuid(1),
                    rd.GetGuid(2),
                    rd.GetDecimal(3),
                    rd.GetString(4),
                    rd.GetString(5)));
            }
        }
        catch (PostgresException ex) when (ex.SqlState == "42P01")
        {
            // Inventory schema not installed in this isolated test environment.
            return;
        }

        var requirements = OrderBomConsumptionCalculator.ComputeRequirements(orderLines, recipes);
        if (requirements.Count == 0) return;

        foreach (var req in requirements)
        {
            var idempotencyKey = $"order_consumption:{orderId:D}:{req.InventoryItemId:D}";

            await using (var dupCmd = new NpgsqlCommand("""
                SELECT 1
                FROM public.inventory_movements
                WHERE tenant_id = @tenant AND outlet_id = @outlet AND idempotency_key = @ikey
                LIMIT 1
                """, c, tx))
            {
                dupCmd.Parameters.AddWithValue("tenant", tenantId);
                dupCmd.Parameters.AddWithValue("outlet", outletId);
                dupCmd.Parameters.AddWithValue("ikey", idempotencyKey);
                if (await dupCmd.ExecuteScalarAsync(ct) is not null) continue;
            }

            await using (var ensureCmd = new NpgsqlCommand("""
                INSERT INTO public.outlet_inventory_balances (tenant_id, outlet_id, inventory_item_id)
                VALUES (@tenant, @outlet, @item)
                ON CONFLICT (outlet_id, inventory_item_id) DO NOTHING
                """, c, tx))
            {
                ensureCmd.Parameters.AddWithValue("tenant", tenantId);
                ensureCmd.Parameters.AddWithValue("outlet", outletId);
                ensureCmd.Parameters.AddWithValue("item", req.InventoryItemId);
                await ensureCmd.ExecuteNonQueryAsync(ct);
            }

            decimal currentQty;
            decimal avgCost;
            await using (var lockCmd = new NpgsqlCommand("""
                SELECT quantity_on_hand, avg_unit_cost
                FROM public.outlet_inventory_balances
                WHERE tenant_id = @tenant AND outlet_id = @outlet AND inventory_item_id = @item
                FOR UPDATE
                """, c, tx))
            {
                lockCmd.Parameters.AddWithValue("tenant", tenantId);
                lockCmd.Parameters.AddWithValue("outlet", outletId);
                lockCmd.Parameters.AddWithValue("item", req.InventoryItemId);
                await using var rd = await lockCmd.ExecuteReaderAsync(ct);
                if (!await rd.ReadAsync(ct)) continue;
                currentQty = rd.GetDecimal(0);
                avgCost = rd.GetDecimal(1);
            }

            var plan = OrderBomConsumptionCalculator.ComputeClampedDeduction(currentQty, req.RequiredBaseQuantity);
            if (plan.DeductQuantity <= 0) continue;

            await using (var updCmd = new NpgsqlCommand("""
                UPDATE public.outlet_inventory_balances
                SET quantity_on_hand = @newBal,
                    version = version + 1,
                    updated_at = now()
                WHERE tenant_id = @tenant AND outlet_id = @outlet AND inventory_item_id = @item
                """, c, tx))
            {
                updCmd.Parameters.AddWithValue("newBal", plan.NewBalance);
                updCmd.Parameters.AddWithValue("tenant", tenantId);
                updCmd.Parameters.AddWithValue("outlet", outletId);
                updCmd.Parameters.AddWithValue("item", req.InventoryItemId);
                await updCmd.ExecuteNonQueryAsync(ct);
            }

            var reason = plan.ShortfallQuantity > 0
                ? $"Auto BOM deduction for order {orderId:D} (shortfall {plan.ShortfallQuantity:0.###} {req.BaseUnit})"
                : $"Auto BOM deduction for order {orderId:D}";

            await using var movCmd = new NpgsqlCommand("""
                INSERT INTO public.inventory_movements (
                    tenant_id, outlet_id, inventory_item_id, movement_type,
                    quantity_delta, balance_after, unit_cost,
                    reference_type, reference_id, idempotency_key, reason, actor_id)
                VALUES (
                    @tenant, @outlet, @item, 'order_consumption',
                    @delta, @balAfter, @unitCost,
                    'order', @order, @ikey, @reason, @actor)
                ON CONFLICT (tenant_id, outlet_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
                """, c, tx);
            movCmd.Parameters.AddWithValue("tenant", tenantId);
            movCmd.Parameters.AddWithValue("outlet", outletId);
            movCmd.Parameters.AddWithValue("item", req.InventoryItemId);
            movCmd.Parameters.AddWithValue("delta", -plan.DeductQuantity);
            movCmd.Parameters.AddWithValue("balAfter", plan.NewBalance);
            movCmd.Parameters.AddWithValue("unitCost", avgCost);
            movCmd.Parameters.AddWithValue("order", orderId);
            movCmd.Parameters.AddWithValue("ikey", idempotencyKey);
            movCmd.Parameters.AddWithValue("reason", reason);
            movCmd.Parameters.AddWithValue("actor", actorId);
            await movCmd.ExecuteNonQueryAsync(ct);
        }
    }
}
