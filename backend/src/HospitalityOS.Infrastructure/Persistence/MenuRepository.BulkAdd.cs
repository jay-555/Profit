using HospitalityOS.Application.DTOs.Menu;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed partial class MenuRepository
{
    public async Task<bool> TryAddDishesAsync(
        Guid tenantId,
        IReadOnlyList<NewMenuCategory> categories,
        IReadOnlyList<UpsertMenuItemRequest> dishes,
        CancellationToken cancellationToken = default)
    {
        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var tx = await connection.BeginNamedTransactionAsync(cancellationToken);
        await CatalogTransactionLock.Acquire(connection, tx, tenantId, cancellationToken);
        if (await AnyDishExistsAsync(connection, tx, tenantId, dishes, cancellationToken)) return false;

        // Sent together: one round trip per dish would take minutes for a full menu on a hosted database.
        await using var batch = new NpgsqlBatch(connection, tx);
        void Add(string sql, params (string Name, object? Value)[] values)
        {
            var command = new NpgsqlBatchCommand(sql);
            command.Parameters.AddWithValue("tenantId", tenantId);
            foreach (var (name, value) in values) command.Parameters.AddWithValue(name, value ?? DBNull.Value);
            batch.BatchCommands.Add(command);
        }

        foreach (var category in categories)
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
        foreach (var dish in dishes) AddDish(dish, Add);

        try
        {
            await batch.ExecuteNonQueryAsync(cancellationToken);
            foreach (var sharedGroupId in sharedGroupIds)
            {
                await SharedAddonCopies.UpdateAsync(connection, tx, sharedGroupId, null, cancellationToken);
            }
            await tx.CommitAsync(cancellationToken);
            return true;
        }
        catch (PostgresException ex) when (ex.SqlState is PostgresErrorCodes.UniqueViolation or PostgresErrorCodes.ForeignKeyViolation)
        {
            return false;
        }
    }

    private static void AddDish(UpsertMenuItemRequest dish, Action<string, (string, object?)[]> add)
    {
        var dishId = Guid.NewGuid();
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
