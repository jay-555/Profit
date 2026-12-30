using HospitalityOS.Application.DTOs.Menu;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed partial class MenuRepository
{
    public async Task<bool> TryEditDishesAsync(
        Guid tenantId,
        BulkEditDishesRequest request,
        IReadOnlyList<BulkNewPrice> prices,
        Guid? actorUserId,
        CancellationToken cancellationToken = default)
    {
        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var tx = await connection.BeginNamedTransactionAsync(cancellationToken);
        await CatalogTransactionLock.Acquire(connection, tx, tenantId, cancellationToken);
        var dishIds = request.Dishes.Select(dish => dish.Id).ToArray();

        // Asked under the catalog lock, so sending the same price change twice at once cannot apply it twice.
        await using (var unchanged = new NpgsqlCommand("""
            SELECT count(*)::int FROM public.menu_items item
            JOIN unnest(@ids, @versions) AS chosen(id, version) ON chosen.id = item.id AND chosen.version = item.updated_at
            WHERE item.tenant_id = @tenantId AND item.archived_at IS NULL
            """, connection, tx))
        {
            unchanged.Parameters.AddWithValue("tenantId", tenantId);
            unchanged.Parameters.AddWithValue("ids", dishIds);
            unchanged.Parameters.AddWithValue("versions", request.Dishes.Select(dish => dish.ExpectedUpdatedAt.ToUniversalTime()).ToArray());
            if ((int)(await unchanged.ExecuteScalarAsync(cancellationToken))! != dishIds.Length) return false;
        }

        if (request.HsnCode is not null || request.PackingCharge is not null)
        {
            if (!(await MenuExtrasSql.ForAsync(connection, tx, cancellationToken)).Applied) throw new MenuExtrasUnavailableException();
        }

        var orderType = request.PriceChange?.OrderType;
        if (orderType is not null && !(await MenuExtrasSql.ForAsync(connection, tx, cancellationToken)).OrderPricesApplied)
        {
            throw new MenuOrderPricesUnavailableException();
        }

        var keepsReturnTimes = (await MenuExtrasSql.ForAsync(connection, tx, cancellationToken)).OrderPricesApplied;
        await using var batch = new NpgsqlBatch(connection, tx);
        void Add(string sql, params (string Name, object? Value)[] values)
        {
            var command = new NpgsqlBatchCommand(sql);
            command.Parameters.AddWithValue("tenantId", tenantId);
            foreach (var (name, value) in values) command.Parameters.AddWithValue(name, value ?? DBNull.Value);
            batch.BatchCommands.Add(command);
        }

        if (request.IsAvailable is bool isAvailable)
        {
            AddAvailability(isAvailable);
        }
        if (request.HsnCode is not null || request.PackingCharge is not null)
        {
            Add("""
                UPDATE public.menu_items
                SET hsn_code = CASE WHEN @hsnCode::text IS NULL THEN hsn_code ELSE nullif(@hsnCode::text, '') END,
                    packing_charge = coalesce(@packingCharge::numeric, packing_charge), updated_at = clock_timestamp()
                WHERE tenant_id = @tenantId AND id = ANY(@ids)
                """, ("ids", dishIds), ("hsnCode", request.HsnCode), ("packingCharge", request.PackingCharge));
        }
        if (request.TaxCategory is not null || request.DietaryType is not null)
        {
            Add("""
                UPDATE public.menu_items SET tax_category = coalesce(@taxCategory::text, tax_category),
                    dietary_type = coalesce(@dietaryType::text, dietary_type), updated_at = clock_timestamp()
                WHERE tenant_id = @tenantId AND id = ANY(@ids)
                """, ("ids", dishIds), ("taxCategory", request.TaxCategory), ("dietaryType", request.DietaryType));
        }
        if (orderType is not null && prices.Count > 0)
        {
            Add("""
                INSERT INTO public.order_menu_prices (tenant_id, order_type, menu_item_id, variant_id, price)
                SELECT @tenantId, @orderType, priced.dish_id, nullif(priced.variant_id, '00000000-0000-0000-0000-000000000000'), priced.price
                FROM unnest(@pricedIds, @variantIds, @prices) AS priced(dish_id, variant_id, price)
                ON CONFLICT (menu_item_id, order_type, (COALESCE(variant_id, '00000000-0000-0000-0000-000000000000'::uuid)),
                    (COALESCE(outlet_id, '00000000-0000-0000-0000-000000000000'::uuid))) DO UPDATE SET price = excluded.price
                """, ("orderType", orderType), ("pricedIds", prices.Select(price => price.DishId).ToArray()),
                ("variantIds", prices.Select(price => price.VariantId ?? Guid.Empty).ToArray()), ("prices", prices.Select(price => price.NewPrice).ToArray()));
            Add("UPDATE public.menu_items SET updated_at = clock_timestamp() WHERE tenant_id = @tenantId AND id = ANY(@ids)", ("ids", dishIds));
            prices = [];
        }
        if (request.CategoryId is not null || request.StationId is not null || prices.Count > 0)
        {
            var basePrices = prices.Where(price => price.VariantId is null).ToArray();
            Add("""
                UPDATE public.menu_items item
                SET category_id = coalesce(@categoryId::uuid, item.category_id),
                    station_id = coalesce(@stationId::uuid, item.station_id),
                    base_price = coalesce((SELECT priced.price FROM unnest(@pricedIds, @prices) AS priced(id, price) WHERE priced.id = item.id), item.base_price),
                    updated_at = clock_timestamp()
                WHERE item.tenant_id = @tenantId AND item.id = ANY(@ids)
                """,
                ("ids", dishIds), ("categoryId", request.CategoryId), ("stationId", request.StationId),
                ("pricedIds", basePrices.Select(price => price.DishId).ToArray()), ("prices", basePrices.Select(price => price.NewPrice).ToArray()));

            var variantPrices = prices.Where(price => price.VariantId is not null).ToArray();
            Add("""
                UPDATE public.menu_item_variants variant SET price = priced.price, updated_at = now()
                FROM unnest(@variantIds, @prices) AS priced(id, price)
                WHERE variant.tenant_id = @tenantId AND variant.id = priced.id
                """,
                ("variantIds", variantPrices.Select(price => price.VariantId!.Value).ToArray()),
                ("prices", variantPrices.Select(price => price.NewPrice).ToArray()));
        }

        try
        {
            await batch.ExecuteNonQueryAsync(cancellationToken);
            await tx.CommitAsync(cancellationToken);
            return true;
        }
        catch (PostgresException ex) when (ex.SqlState == PostgresErrorCodes.ForeignKeyViolation)
        {
            return false;
        }

        void AddAvailability(bool available)
        {
            // Each dish that really changes gets an entry in its 86 history, written before the change.
            Add("""
                INSERT INTO public.menu_availability_logs (tenant_id, outlet_id, menu_item_id, previous_available, new_available, reason, changed_by)
                SELECT @tenantId, @outletId::uuid, item.id, coalesce(outlet.is_available, item.is_available), @available, @reason::text, @actor::uuid
                FROM public.menu_items item
                LEFT JOIN public.outlet_menu_items outlet
                  ON outlet.menu_item_id = item.id AND outlet.tenant_id = @tenantId AND outlet.outlet_id = @outletId::uuid
                WHERE item.tenant_id = @tenantId AND item.id = ANY(@ids)
                  AND coalesce(outlet.is_available, item.is_available) <> @available
                """,
                ("ids", dishIds), ("outletId", request.OutletId), ("available", available), ("reason", request.Reason), ("actor", actorUserId));

            if (keepsReturnTimes)
            {
                // Chosen here with no return time, so an earlier one no longer counts.
                Add("DELETE FROM public.menu_stock_returns WHERE tenant_id = @tenantId AND menu_item_id = ANY(@ids) AND outlet_id IS NOT DISTINCT FROM @outletId::uuid",
                    ("ids", dishIds), ("outletId", request.OutletId));
            }
            if (request.OutletId is null)
            {
                Add("""
                    UPDATE public.menu_items SET is_available = @available, updated_at = clock_timestamp()
                    WHERE tenant_id = @tenantId AND id = ANY(@ids) AND is_available <> @available
                    """, ("ids", dishIds), ("available", available));
                return;
            }

            Add("""
                INSERT INTO public.outlet_menu_items (tenant_id, outlet_id, menu_item_id, is_enabled, is_available, updated_by, updated_at)
                SELECT @tenantId, @outletId, id, true, @available, @actor::uuid, now() FROM unnest(@ids) AS chosen(id)
                ON CONFLICT (tenant_id, outlet_id, menu_item_id) DO UPDATE SET
                    is_available = EXCLUDED.is_available, updated_by = EXCLUDED.updated_by, updated_at = now()
                """, ("ids", dishIds), ("outletId", request.OutletId), ("available", available), ("actor", actorUserId));
        }
    }
}
