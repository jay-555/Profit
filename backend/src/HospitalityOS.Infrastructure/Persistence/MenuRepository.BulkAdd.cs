using HospitalityOS.Application.DTOs.Menu;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed partial class MenuRepository
{
    public Task<bool> TryAddDishesAsync(
        Guid tenantId,
        IReadOnlyList<NewMenuCategory> categories,
        IReadOnlyList<UpsertMenuItemRequest> dishes,
        CancellationToken cancellationToken = default) =>
        TrySaveListAsync(tenantId, new(categories, dishes.Select(dish => new MenuListDish(Guid.NewGuid(), true, dish, [])).ToArray(), [], []), null, cancellationToken);

    public async Task<bool> TrySaveListAsync(
        Guid tenantId, MenuListChange change, Guid? actorUserId, CancellationToken cancellationToken = default)
    {
        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var tx = await connection.BeginNamedTransactionAsync(cancellationToken);
        await CatalogTransactionLock.Acquire(connection, tx, tenantId, cancellationToken);
        var added = change.Dishes.Where(dish => dish.IsNew).ToArray();
        var dishes = added.Select(dish => dish.Dish).ToArray();
        if (await AnyDishExistsAsync(connection, tx, tenantId, dishes, cancellationToken)) return false;
        if (!await RemoveAddedAsync(connection, tx, tenantId, change, cancellationToken)) return false;

        // Sent together: one round trip per dish would take minutes for a full menu on a hosted database.
        await using var batch = new NpgsqlBatch(connection, tx);
        void Add(string sql, params (string Name, object? Value)[] values)
        {
            var command = new NpgsqlBatchCommand(sql);
            command.Parameters.AddWithValue("tenantId", tenantId);
            foreach (var (name, value) in values) command.Parameters.AddWithValue(name, value ?? DBNull.Value);
            batch.BatchCommands.Add(command);
        }

        foreach (var category in change.Categories)
        {
            Add("""
                INSERT INTO public.menu_categories (id, tenant_id, name, slug, sort_order, is_active)
                VALUES (@id, @tenantId, @name, @slug, @sortOrder, true)
                """, ("id", category.Id), ("name", category.Name), ("slug", category.Slug), ("sortOrder", category.SortOrder));
        }
        var sharedGroupIds = dishes.SelectMany(dish => dish.ModifierGroups ?? []).Where(group => group.SharedGroupId is not null)
            .Select(group => group.SharedGroupId!.Value).Distinct().ToArray();
        var extras = await MenuExtrasSql.ForAsync(connection, tx, cancellationToken);
        if (!extras.Applied && (sharedGroupIds.Length > 0 || dishes.Any(dish => !string.IsNullOrEmpty(dish.HsnCode) || dish.PackingCharge > 0)))
        {
            throw new MenuExtrasUnavailableException();
        }
        foreach (var dish in added) AddDish(dish.Id, dish.Dish, Add);
        foreach (var dish in change.Dishes)
        {
            foreach (var outlet in dish.Outlets)
            {
                // Stock is the outlet's own business, so a list never touches it.
                Add("""
                    INSERT INTO public.outlet_menu_items (tenant_id, outlet_id, menu_item_id, is_enabled, is_available, price_override, updated_by, updated_at)
                    VALUES (@tenantId, @outletId, @dishId, @isEnabled, true, @price::numeric, @actor::uuid, now())
                    ON CONFLICT (tenant_id, outlet_id, menu_item_id) DO UPDATE SET
                        is_enabled = excluded.is_enabled, price_override = excluded.price_override, updated_by = excluded.updated_by, updated_at = now()
                      WHERE (outlet_menu_items.is_enabled, outlet_menu_items.price_override) IS DISTINCT FROM (excluded.is_enabled, excluded.price_override)
                    """, ("dishId", dish.Id), ("outletId", outlet.OutletId), ("isEnabled", outlet.IsEnabled), ("price", outlet.PriceOverride), ("actor", actorUserId));
            }
        }

        try
        {
            if (batch.BatchCommands.Count > 0) await batch.ExecuteNonQueryAsync(cancellationToken);
            foreach (var sharedGroupId in sharedGroupIds)
            {
                await SharedAddonCopies.UpdateAsync(connection, tx, sharedGroupId, null, cancellationToken);
            }
            foreach (var dish in added)
            {
                if (dish.Dish.ComboItems is { Count: > 0 }) await SaveExtrasAsync(connection, tx, tenantId, dish.Id, dish.Dish, cancellationToken);
                await SaveOrderPricesAsync(connection, tx, tenantId, dish.Id, dish.Dish, cancellationToken);
                await SaveTimedMenusAsync(connection, tx, tenantId, dish.Id, dish.Dish.TimedMenuIds, cancellationToken);
            }
            var changed = change.Dishes.Where(dish => !dish.IsNew).ToArray();
            await FreeShortCodesAsync(connection, tx, tenantId, changed, cancellationToken);
            foreach (var dish in changed) await UpdateDishAsync(connection, tx, tenantId, dish.Id, dish.Dish, cancellationToken);
            await tx.CommitAsync(cancellationToken);
            return true;
        }
        catch (PostgresException ex) when (ex.SqlState is PostgresErrorCodes.UniqueViolation or PostgresErrorCodes.ForeignKeyViolation)
        {
            return false;
        }
    }

    /// <summary>
    /// Takes back dishes that an earlier list added, and the categories it made when nothing else is in them. Returns false when one of
    /// the dishes was changed, ordered or used in a recipe since.
    /// </summary>
    private static async Task<bool> RemoveAddedAsync(
        NpgsqlConnection connection, NpgsqlTransaction tx, Guid tenantId, MenuListChange change, CancellationToken cancellationToken)
    {
        if (change.Remove.Count == 0 && change.RemoveCategories.Count == 0) return true;
        var ids = change.Remove.Select(dish => dish.Id).ToArray();
        foreach (var table in new[] { "public.restaurant_order_items", "public.menu_item_recipes" })
        {
            await using var there = new NpgsqlCommand($"SELECT to_regclass('{table}') IS NOT NULL", connection, tx);
            if (await there.ExecuteScalarAsync(cancellationToken) is not true) continue;
            await using var used = new NpgsqlCommand($"SELECT EXISTS (SELECT 1 FROM {table} WHERE tenant_id = @tenantId AND menu_item_id = ANY(@ids))", connection, tx);
            used.Parameters.AddWithValue("tenantId", tenantId);
            used.Parameters.AddWithValue("ids", ids);
            if (await used.ExecuteScalarAsync(cancellationToken) is true) return false;
        }

        // A combo goes before the dishes it holds.
        if ((await MenuExtrasSql.ForAsync(connection, tx, cancellationToken)).Applied)
        {
            await using var contents = new NpgsqlCommand("DELETE FROM public.menu_combo_items WHERE tenant_id = @tenantId AND combo_id = ANY(@ids)", connection, tx);
            contents.Parameters.AddWithValue("tenantId", tenantId);
            contents.Parameters.AddWithValue("ids", ids);
            await contents.ExecuteNonQueryAsync(cancellationToken);
        }
        try
        {
            await using var remove = new NpgsqlCommand("""
                DELETE FROM public.menu_items item USING unnest(@ids, @versions) AS added(id, version)
                WHERE item.tenant_id = @tenantId AND item.id = added.id AND item.updated_at = added.version
                """, connection, tx);
            remove.Parameters.AddWithValue("tenantId", tenantId);
            remove.Parameters.AddWithValue("ids", ids);
            remove.Parameters.AddWithValue("versions", change.Remove.Select(dish => dish.ExpectedUpdatedAt.ToUniversalTime()).ToArray());
            if (await remove.ExecuteNonQueryAsync(cancellationToken) != ids.Length) return false;
        }
        catch (PostgresException ex) when (ex.SqlState == PostgresErrorCodes.ForeignKeyViolation)
        {
            return false;
        }

        await using var categories = new NpgsqlCommand("""
            DELETE FROM public.menu_categories category WHERE category.tenant_id = @tenantId AND category.id = ANY(@ids)
              AND NOT EXISTS (SELECT 1 FROM public.menu_items item WHERE item.category_id = category.id)
            """, connection, tx);
        categories.Parameters.AddWithValue("tenantId", tenantId);
        categories.Parameters.AddWithValue("ids", change.RemoveCategories.ToArray());
        await categories.ExecuteNonQueryAsync(cancellationToken);
        return true;
    }

    /// <summary>Lets a list swap the short codes of two dishes: those that change theirs give the old one up first.</summary>
    private static async Task FreeShortCodesAsync(
        NpgsqlConnection connection, NpgsqlTransaction tx, Guid tenantId, IReadOnlyList<MenuListDish> dishes, CancellationToken cancellationToken)
    {
        if (dishes.Count < 2) return;
        await using var free = new NpgsqlCommand("""
            UPDATE public.menu_items item SET short_code = NULL
            FROM unnest(@ids, @codes) AS wanted(id, code)
            WHERE item.id = wanted.id AND item.tenant_id = @tenantId AND item.short_code IS NOT NULL AND lower(item.short_code) <> lower(wanted.code)
            """, connection, tx);
        free.Parameters.AddWithValue("tenantId", tenantId);
        free.Parameters.AddWithValue("ids", dishes.Select(dish => dish.Id).ToArray());
        free.Parameters.AddWithValue("codes", dishes.Select(dish => dish.Dish.ShortCode ?? string.Empty).ToArray());
        await free.ExecuteNonQueryAsync(cancellationToken);
    }

    private static void AddDish(Guid dishId, UpsertMenuItemRequest dish, Action<string, (string, object?)[]> add)
    {
        add("""
            INSERT INTO public.menu_items (
                id, tenant_id, category_id, station_id, name, short_code, description, image_url,
                dietary_type, is_bestseller, is_available, base_price, cost_price, prep_time_minutes, tax_category)
            VALUES (
                @id, @tenantId, @categoryId, @stationId::uuid, @name, @shortCode::text, @description::text, @imageUrl::text,
                @dietaryType, @isBestseller, @isAvailable, @basePrice, @costPrice, @prepTimeMinutes, @taxCategory)
            """,
            [("id", dishId), ("categoryId", dish.CategoryId), ("stationId", dish.StationId), ("name", dish.Name),
             ("shortCode", dish.ShortCode), ("description", dish.Description), ("imageUrl", dish.ImageUrl),
             ("dietaryType", dish.DietaryType), ("isBestseller", dish.IsBestseller), ("isAvailable", dish.IsAvailable),
             ("basePrice", dish.BasePrice), ("costPrice", dish.CostPrice), ("prepTimeMinutes", dish.PrepTimeMinutes),
             ("taxCategory", dish.TaxCategory)]);

        if (!string.IsNullOrEmpty(dish.HsnCode) || dish.PackingCharge > 0)
        {
            add("UPDATE public.menu_items SET hsn_code = nullif(@hsnCode::text, ''), packing_charge = @packingCharge WHERE id = @dishId AND tenant_id = @tenantId",
                [("dishId", dishId), ("hsnCode", dish.HsnCode), ("packingCharge", dish.PackingCharge ?? 0m)]);
        }

        foreach (var variant in dish.Variants ?? [])
        {
            add("""
                INSERT INTO public.menu_item_variants (tenant_id, menu_item_id, name, price, cost_price, sku, sort_order, is_available)
                VALUES (@tenantId, @dishId, @name, @price, @costPrice, @sku::text, @sortOrder, @isAvailable)
                """,
                [("dishId", dishId), ("name", variant.Name), ("price", variant.Price), ("costPrice", variant.CostPrice),
                 ("sku", variant.Sku), ("sortOrder", variant.SortOrder), ("isAvailable", variant.IsAvailable)]);
        }

        foreach (var group in dish.ModifierGroups ?? [])
        {
            if (group.SharedGroupId is Guid sharedGroupId)
            {
                // Its options are copied in once every dish is saved. A group deleted meanwhile breaks the link, which saves nothing.
                add("""
                    INSERT INTO public.modifier_groups (tenant_id, menu_item_id, name, sort_order, shared_group_id)
                    VALUES (@tenantId, @dishId, coalesce((SELECT name FROM public.shared_addon_groups WHERE id = @sharedGroupId AND tenant_id = @tenantId), 'Deleted'),
                            @sortOrder, (SELECT coalesce((SELECT id FROM public.shared_addon_groups WHERE id = @sharedGroupId AND tenant_id = @tenantId), '00000000-0000-0000-0000-000000000000')))
                    """,
                    [("dishId", dishId), ("sharedGroupId", sharedGroupId), ("sortOrder", group.SortOrder)]);
                continue;
            }

            var groupId = Guid.NewGuid();
            add("""
                INSERT INTO public.modifier_groups (id, tenant_id, menu_item_id, name, min_selections, max_selections, sort_order)
                VALUES (@id, @tenantId, @dishId, @name, @min, @max, @sortOrder)
                """,
                [("id", groupId), ("dishId", dishId), ("name", group.Name), ("min", group.MinSelections),
                 ("max", group.MaxSelections), ("sortOrder", group.SortOrder)]);
            foreach (var option in group.Options ?? [])
            {
                add("""
                    INSERT INTO public.modifier_options (tenant_id, modifier_group_id, name, price, dietary_type, is_available, sort_order)
                    VALUES (@tenantId, @groupId, @name, @price, @dietaryType, @isAvailable, @sortOrder)
                    """,
                    [("groupId", groupId), ("name", option.Name), ("price", option.Price), ("dietaryType", option.DietaryType),
                     ("isAvailable", option.IsAvailable), ("sortOrder", option.SortOrder)]);
            }
        }
    }

    /// <summary>Asked under the catalog lock, so sending the same list twice at once cannot add it twice.</summary>
    private static async Task<bool> AnyDishExistsAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction tx,
        Guid tenantId,
        IReadOnlyList<UpsertMenuItemRequest> dishes,
        CancellationToken cancellationToken)
    {
        await using var cmd = new NpgsqlCommand("""
            SELECT EXISTS (
                SELECT 1 FROM public.menu_items item
                JOIN unnest(@categoryIds, @names) AS wanted(category_id, name)
                  ON wanted.category_id = item.category_id AND lower(btrim(wanted.name)) = lower(btrim(item.name))
                WHERE item.tenant_id = @tenantId AND item.archived_at IS NULL)
            """, connection, tx);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.AddWithValue("categoryIds", dishes.Select(dish => dish.CategoryId).ToArray());
        cmd.Parameters.AddWithValue("names", dishes.Select(dish => dish.Name).ToArray());
        return (bool)(await cmd.ExecuteScalarAsync(cancellationToken))!;
    }
}
