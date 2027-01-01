using HospitalityOS.Application.DTOs.Menu;
using Npgsql;
using NpgsqlTypes;

namespace HospitalityOS.Infrastructure.Persistence;

/// <summary>Takeaway and delivery prices, timed menus on a dish, what a category sets for its dishes, and when sold out dishes return.</summary>
public sealed partial class MenuRepository
{
    /// <summary>Saves only the lists the request sets, after the dish's sizes are saved. Only what differs is written, so the activity log names just that.</summary>
    private static async Task SaveOrderPricesAsync(
        NpgsqlConnection connection, NpgsqlTransaction tx, Guid tenantId, Guid itemId, UpsertMenuItemRequest request, CancellationToken cancellationToken)
    {
        // The dish itself goes by an empty name, and each size by its own.
        var lists = (request.Variants ?? []).Select(variant => (variant.Name, variant.OrderPrices))
            .Append((Name: string.Empty, request.OrderPrices)).Where(list => list.OrderPrices is not null).ToArray();
        if (lists.Length == 0) return;
        var prices = lists.SelectMany(list => list.OrderPrices!.Select(price => (list.Name, Price: price))).ToArray();
        if (!(await MenuExtrasSql.ForAsync(connection, tx, cancellationToken)).OrderPricesApplied)
        {
            if (prices.Length > 0) throw new MenuOrderPricesUnavailableException();
            return;
        }

        await using var save = new NpgsqlCommand("""
            WITH touched AS (
                SELECT '' AS name, NULL::uuid AS variant_id WHERE '' = ANY(@touched)
                UNION ALL
                SELECT lower(size.name), size.id FROM public.menu_item_variants size
                WHERE size.menu_item_id = @itemId AND lower(size.name) IN (SELECT lower(name) FROM unnest(@touched) AS t(name))
            ), wanted AS (
                SELECT t.variant_id, nullif(w.outlet_id, '00000000-0000-0000-0000-000000000000') AS outlet_id, w.order_type, w.price
                FROM unnest(@names, @outletIds, @orderTypes, @prices) AS w(name, outlet_id, order_type, price) JOIN touched t ON t.name = lower(w.name)
            ), gone AS (
                DELETE FROM public.order_menu_prices saved USING touched t
                WHERE saved.menu_item_id = @itemId AND saved.tenant_id = @tenantId AND saved.variant_id IS NOT DISTINCT FROM t.variant_id
                  AND NOT EXISTS (SELECT 1 FROM wanted w WHERE w.variant_id IS NOT DISTINCT FROM saved.variant_id
                    AND w.outlet_id IS NOT DISTINCT FROM saved.outlet_id AND w.order_type = saved.order_type)
            ), kept AS (
                UPDATE public.order_menu_prices saved SET price = w.price FROM wanted w
                WHERE saved.menu_item_id = @itemId AND saved.tenant_id = @tenantId AND w.variant_id IS NOT DISTINCT FROM saved.variant_id
                  AND w.outlet_id IS NOT DISTINCT FROM saved.outlet_id AND w.order_type = saved.order_type AND w.price <> saved.price
            )
            INSERT INTO public.order_menu_prices (tenant_id, outlet_id, order_type, menu_item_id, variant_id, price)
            SELECT @tenantId, w.outlet_id, w.order_type, @itemId, w.variant_id, w.price FROM wanted w
            WHERE NOT EXISTS (SELECT 1 FROM public.order_menu_prices saved WHERE saved.menu_item_id = @itemId
                AND w.variant_id IS NOT DISTINCT FROM saved.variant_id AND w.outlet_id IS NOT DISTINCT FROM saved.outlet_id
                AND w.order_type = saved.order_type)
            """, connection, tx);
        save.Parameters.AddWithValue("tenantId", tenantId);
        save.Parameters.AddWithValue("itemId", itemId);
        save.Parameters.AddWithValue("touched", lists.Select(list => list.Name).ToArray());
        save.Parameters.AddWithValue("names", prices.Select(price => price.Name).ToArray());
        save.Parameters.AddWithValue("outletIds", prices.Select(price => price.Price.OutletId ?? Guid.Empty).ToArray());
        save.Parameters.AddWithValue("orderTypes", prices.Select(price => price.Price.OrderType).ToArray());
        save.Parameters.AddWithValue("prices", prices.Select(price => price.Price.Price).ToArray());
        await SaveOrGoneAsync(save, cancellationToken);
    }

    private static async Task SaveTimedMenusAsync(
        NpgsqlConnection connection, NpgsqlTransaction tx, Guid tenantId, Guid itemId, IReadOnlyList<Guid>? timedMenuIds, CancellationToken cancellationToken)
    {
        if (timedMenuIds is null) return;
        if (!(await MenuExtrasSql.ForAsync(connection, tx, cancellationToken)).Applied)
        {
            if (timedMenuIds.Count > 0) throw new MenuExtrasUnavailableException();
            return;
        }

        var wanted = timedMenuIds.Distinct().ToArray();
        await using var save = new NpgsqlCommand("""
            WITH gone AS (
                DELETE FROM public.timed_menu_items saved
                WHERE saved.menu_item_id = @itemId AND saved.tenant_id = @tenantId AND NOT (saved.timed_menu_id = ANY(@wanted))
            ), added AS (
                INSERT INTO public.timed_menu_items (timed_menu_id, menu_item_id, tenant_id)
                SELECT menu.id, @itemId, @tenantId FROM public.timed_menus menu WHERE menu.id = ANY(@wanted) AND menu.tenant_id = @tenantId
                ON CONFLICT DO NOTHING
            )
            SELECT count(*)::int FROM public.timed_menus menu WHERE menu.id = ANY(@wanted) AND menu.tenant_id = @tenantId
            """, connection, tx);
        save.Parameters.AddWithValue("tenantId", tenantId);
        save.Parameters.AddWithValue("itemId", itemId);
        save.Parameters.AddWithValue("wanted", wanted);
        // One of the menus was deleted since the form was opened.
        if ((int)(await save.ExecuteScalarAsync(cancellationToken))! != wanted.Length) throw new CatalogIdentityException();
    }

    private static async Task SaveOrGoneAsync(NpgsqlCommand save, CancellationToken cancellationToken)
    {
        try
        {
            await save.ExecuteNonQueryAsync(cancellationToken);
        }
        catch (PostgresException ex) when (ex.SqlState == PostgresErrorCodes.ForeignKeyViolation)
        {
            // An outlet or station was deleted between the check and the save.
            throw new CatalogIdentityException();
        }
    }

    private sealed record DishLinks(
        ILookup<(Guid Dish, Guid? Variant), OrderPriceDto> Prices, ILookup<Guid, Guid> TimedMenus, ILookup<Guid, (Guid? Outlet, DateTimeOffset At)> Returns);

    private static async Task<DishLinks> LoadLinksAsync(
        NpgsqlConnection connection, NpgsqlTransaction? tx, Guid tenantId, Guid[] itemIds, CancellationToken cancellationToken)
    {
        var prices = new List<(Guid Dish, Guid? Variant, OrderPriceDto Price)>();
        var menus = new List<(Guid Dish, Guid Menu)>();
        var returns = new List<(Guid Dish, Guid? Outlet, DateTimeOffset At)>();
        var extras = await MenuExtrasSql.ForAsync(connection, tx, cancellationToken);
        async Task Read(string sql, Action<NpgsqlDataReader> add)
        {
            await using var cmd = new NpgsqlCommand(sql, connection, tx);
            cmd.Parameters.AddWithValue("tenantId", tenantId);
            cmd.Parameters.AddWithValue("itemIds", itemIds);
            await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken)) add(reader);
        }

        if (extras.Applied)
        {
            await Read("SELECT menu_item_id, timed_menu_id FROM public.timed_menu_items WHERE tenant_id = @tenantId AND menu_item_id = ANY(@itemIds) ORDER BY timed_menu_id",
                row => menus.Add((row.GetGuid(0), row.GetGuid(1))));
        }
        if (extras.OrderPricesApplied)
        {
            await Read("""
                SELECT menu_item_id, variant_id, outlet_id, order_type, price FROM public.order_menu_prices
                WHERE tenant_id = @tenantId AND menu_item_id = ANY(@itemIds) ORDER BY outlet_id NULLS FIRST, order_type DESC
                """,
                row => prices.Add((row.GetGuid(0), row.IsDBNull(1) ? null : row.GetGuid(1),
                    new OrderPriceDto(row.IsDBNull(2) ? null : row.GetGuid(2), row.GetString(3), row.GetDecimal(4)))));
            await Read("SELECT menu_item_id, outlet_id, returns_at FROM public.menu_stock_returns WHERE tenant_id = @tenantId AND menu_item_id = ANY(@itemIds)",
                row => returns.Add((row.GetGuid(0), row.IsDBNull(1) ? null : row.GetGuid(1), row.GetFieldValue<DateTimeOffset>(2))));
        }
        return new(prices.ToLookup(price => (price.Dish, price.Variant), price => price.Price),
            menus.ToLookup(menu => menu.Dish, menu => menu.Menu), returns.ToLookup(back => back.Dish, back => (back.Outlet, back.At)));
    }

    private static async Task SaveCategoryDefaultsAsync(
        NpgsqlConnection connection, NpgsqlTransaction tx, Guid tenantId, Guid categoryId, CategoryDefaultsRequest? defaults, CancellationToken cancellationToken)
    {
        if (defaults is null) return;
        var kitchens = defaults.Kitchens ?? [];
        if (!(await MenuExtrasSql.ForAsync(connection, tx, cancellationToken)).OrderPricesApplied)
        {
            if (defaults.TaxCategory is not null || defaults.PrepMinutes is not null || kitchens.Count > 0) throw new MenuOrderPricesUnavailableException();
            return;
        }

        await using var save = new NpgsqlCommand("""
            WITH category AS (
                UPDATE public.menu_categories SET default_tax_category = @tax, default_prep_minutes = @prep
                WHERE id = @categoryId AND tenant_id = @tenantId AND (default_tax_category, default_prep_minutes) IS DISTINCT FROM (@tax, @prep)
            ), wanted AS (
                SELECT * FROM unnest(@outletIds, @stationIds) AS w(outlet_id, station_id)
            ), gone AS (
                DELETE FROM public.menu_category_stations saved WHERE saved.category_id = @categoryId AND saved.tenant_id = @tenantId
                  AND NOT EXISTS (SELECT 1 FROM wanted w WHERE w.outlet_id = saved.outlet_id)
            )
            INSERT INTO public.menu_category_stations (category_id, outlet_id, station_id, tenant_id)
            SELECT @categoryId, w.outlet_id, w.station_id, @tenantId FROM wanted w
            ON CONFLICT (category_id, outlet_id) DO UPDATE SET station_id = excluded.station_id
              WHERE menu_category_stations.station_id <> excluded.station_id
            """, connection, tx);
        save.Parameters.AddWithValue("tenantId", tenantId);
        save.Parameters.AddWithValue("categoryId", categoryId);
        save.Parameters.Add(new NpgsqlParameter("tax", NpgsqlDbType.Text) { Value = (object?)defaults.TaxCategory ?? DBNull.Value });
        save.Parameters.Add(new NpgsqlParameter("prep", NpgsqlDbType.Integer) { Value = (object?)defaults.PrepMinutes ?? DBNull.Value });
        save.Parameters.AddWithValue("outletIds", kitchens.Select(kitchen => kitchen.OutletId).ToArray());
        save.Parameters.AddWithValue("stationIds", kitchens.Select(kitchen => kitchen.StationId).ToArray());
        await SaveOrGoneAsync(save, cancellationToken);
    }

    private static async Task<IReadOnlyList<MenuCategoryDto>> WithDefaultsAsync(
        NpgsqlConnection connection, NpgsqlTransaction? tx, Guid tenantId, IReadOnlyList<MenuCategoryDto> categories, CancellationToken cancellationToken)
    {
        if (categories.Count == 0 || !(await MenuExtrasSql.ForAsync(connection, tx, cancellationToken)).OrderPricesApplied) return categories;
        var kitchens = new List<(Guid Category, CategoryKitchenDto Kitchen)>();
        var defaults = new Dictionary<Guid, (string? Tax, int? Prep)>();
        await using (var cmd = new NpgsqlCommand("SELECT id, default_tax_category, default_prep_minutes FROM public.menu_categories WHERE tenant_id = @tenantId", connection, tx))
        {
            cmd.Parameters.AddWithValue("tenantId", tenantId);
            await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
                defaults[reader.GetGuid(0)] = (reader.IsDBNull(1) ? null : reader.GetString(1), reader.IsDBNull(2) ? null : reader.GetInt32(2));
        }
        await using (var cmd = new NpgsqlCommand("SELECT category_id, outlet_id, station_id FROM public.menu_category_stations WHERE tenant_id = @tenantId ORDER BY outlet_id", connection, tx))
        {
            cmd.Parameters.AddWithValue("tenantId", tenantId);
            await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken)) kitchens.Add((reader.GetGuid(0), new(reader.GetGuid(1), reader.GetGuid(2))));
        }
        var byCategory = kitchens.ToLookup(kitchen => kitchen.Category, kitchen => kitchen.Kitchen);
        return categories.Select(category => category with
        {
            DefaultTaxCategory = defaults.GetValueOrDefault(category.Id).Tax,
            DefaultPrepMinutes = defaults.GetValueOrDefault(category.Id).Prep,
            Kitchens = byCategory[category.Id].ToArray()
        }).ToArray();
    }

    /// <summary>Remembers when a dish just marked sold out comes back, or forgets an earlier time.</summary>
    private static async Task SaveStockReturnAsync(
        NpgsqlConnection connection, NpgsqlTransaction tx, Guid tenantId, Guid itemId, Guid? outletId, string? until, CancellationToken cancellationToken)
    {
        if (!(await MenuExtrasSql.ForAsync(connection, tx, cancellationToken)).OrderPricesApplied)
        {
            if (until is not null) throw new MenuOrderPricesUnavailableException();
            return;
        }

        // "Tomorrow" is 6 in the morning by the restaurant's clock: after the last orders of a late night, and before breakfast.
        await using var save = new NpgsqlCommand("""
            WITH gone AS (
                DELETE FROM public.menu_stock_returns WHERE @until IS NULL AND menu_item_id = @itemId AND tenant_id = @tenantId AND outlet_id IS NOT DISTINCT FROM @outletId
            )
            INSERT INTO public.menu_stock_returns (tenant_id, menu_item_id, outlet_id, returns_at)
            SELECT tenant.id, @itemId, @outletId, CASE @until WHEN 'hour' THEN now() + interval '1 hour'
                ELSE (date_trunc('day', now() AT TIME ZONE tenant.timezone - interval '6 hours') + interval '1 day 6 hours') AT TIME ZONE tenant.timezone END
            FROM public.tenants tenant WHERE tenant.id = @tenantId AND @until IS NOT NULL
            ON CONFLICT (menu_item_id, (COALESCE(outlet_id, '00000000-0000-0000-0000-000000000000'::uuid))) DO UPDATE SET returns_at = excluded.returns_at
            """, connection, tx);
        save.Parameters.AddWithValue("tenantId", tenantId);
        save.Parameters.AddWithValue("itemId", itemId);
        save.Parameters.Add(new NpgsqlParameter("outletId", NpgsqlDbType.Uuid) { Value = (object?)outletId ?? DBNull.Value });
        save.Parameters.Add(new NpgsqlParameter("until", NpgsqlDbType.Text) { Value = (object?)until ?? DBNull.Value });
        await save.ExecuteNonQueryAsync(cancellationToken);
    }
}
