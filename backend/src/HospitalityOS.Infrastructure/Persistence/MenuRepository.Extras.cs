using HospitalityOS.Application.DTOs.Menu;
using Npgsql;
using NpgsqlTypes;

namespace HospitalityOS.Infrastructure.Persistence;

/// <summary>HSN codes, packing charges, combos and the link to shared add-on groups on one dish.</summary>
public sealed partial class MenuRepository
{
    public async Task<IReadOnlyList<string>> GetCombosWithDishAsync(Guid tenantId, Guid itemId, CancellationToken cancellationToken = default)
    {
        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        if (!(await MenuExtrasSql.ForAsync(connection, null, cancellationToken)).Applied) return [];

        await using var cmd = new NpgsqlCommand("""
            SELECT DISTINCT combo.name FROM public.menu_combo_items part
            JOIN public.menu_items combo ON combo.id = part.combo_id
            WHERE part.tenant_id = @tenantId AND part.menu_item_id = @itemId AND combo.archived_at IS NULL
            ORDER BY combo.name
            """, connection);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.AddWithValue("itemId", itemId);
        var names = new List<string>();
        await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken)) names.Add(reader.GetString(0));
        return names;
    }

    /// <summary>Saves only what the request sets, so a database without the update keeps saving ordinary dishes.</summary>
    private static async Task SaveExtrasAsync(
        NpgsqlConnection connection, NpgsqlTransaction tx, Guid tenantId, Guid itemId, UpsertMenuItemRequest request, CancellationToken cancellationToken)
    {
        if (request is { HsnCode: null, PackingCharge: null, ComboItems: null }) return;
        if (!(await MenuExtrasSql.ForAsync(connection, tx, cancellationToken)).Applied)
        {
            if (!string.IsNullOrEmpty(request.HsnCode) || request.PackingCharge > 0 || request.ComboItems is { Count: > 0 })
            {
                throw new MenuExtrasUnavailableException();
            }
            return;
        }

        await using (var dish = new NpgsqlCommand("""
            UPDATE public.menu_items
            SET hsn_code = CASE WHEN @hsnCode IS NULL THEN hsn_code ELSE nullif(@hsnCode, '') END,
                packing_charge = coalesce(@packingCharge, packing_charge)
            WHERE id = @itemId AND tenant_id = @tenantId
            """, connection, tx))
        {
            dish.Parameters.AddWithValue("tenantId", tenantId);
            dish.Parameters.AddWithValue("itemId", itemId);
            dish.Parameters.Add(new NpgsqlParameter("hsnCode", NpgsqlDbType.Text) { Value = (object?)request.HsnCode ?? DBNull.Value });
            dish.Parameters.Add(new NpgsqlParameter("packingCharge", NpgsqlDbType.Numeric) { Value = (object?)request.PackingCharge ?? DBNull.Value });
            await dish.ExecuteNonQueryAsync(cancellationToken);
        }
        if (request.ComboItems is null) return;

        // Only what differs is written, so the activity log names just what changed.
        await using var contents = new NpgsqlCommand("""
            WITH wanted AS (
                SELECT dish_id, nullif(variant_id, '00000000-0000-0000-0000-000000000000') AS variant_id, quantity, position::int AS position
                FROM unnest(@dishIds, @variantIds, @quantities) WITH ORDINALITY AS w(dish_id, variant_id, quantity, position)
            ), gone AS (
                DELETE FROM public.menu_combo_items saved WHERE saved.combo_id = @itemId AND saved.tenant_id = @tenantId
                  AND NOT EXISTS (SELECT 1 FROM wanted w WHERE w.dish_id = saved.menu_item_id AND w.variant_id IS NOT DISTINCT FROM saved.variant_id)
            ), kept AS (
                UPDATE public.menu_combo_items saved SET quantity = w.quantity, sort_order = w.position FROM wanted w
                WHERE saved.combo_id = @itemId AND saved.tenant_id = @tenantId
                  AND w.dish_id = saved.menu_item_id AND w.variant_id IS NOT DISTINCT FROM saved.variant_id
                  AND (saved.quantity, saved.sort_order) IS DISTINCT FROM (w.quantity, w.position)
            )
            INSERT INTO public.menu_combo_items (tenant_id, combo_id, menu_item_id, variant_id, quantity, sort_order)
            SELECT @tenantId, @itemId, w.dish_id, w.variant_id, w.quantity, w.position FROM wanted w
            WHERE NOT EXISTS (SELECT 1 FROM public.menu_combo_items saved WHERE saved.combo_id = @itemId
                AND saved.menu_item_id = w.dish_id AND saved.variant_id IS NOT DISTINCT FROM w.variant_id)
            """, connection, tx);
        contents.Parameters.AddWithValue("tenantId", tenantId);
        contents.Parameters.AddWithValue("itemId", itemId);
        contents.Parameters.AddWithValue("dishIds", request.ComboItems.Select(item => item.MenuItemId).ToArray());
        contents.Parameters.AddWithValue("variantIds", request.ComboItems.Select(item => item.VariantId ?? Guid.Empty).ToArray());
        contents.Parameters.AddWithValue("quantities", request.ComboItems.Select(item => item.Quantity).ToArray());
        try
        {
            await contents.ExecuteNonQueryAsync(cancellationToken);
        }
        catch (PostgresException ex) when (ex.SqlState == PostgresErrorCodes.ForeignKeyViolation)
        {
            // A dish or size was deleted between the check and the save.
            throw new CatalogIdentityException();
        }
    }

    private static async Task<Dictionary<Guid, List<ComboItemDto>>> LoadComboItemsAsync(
        NpgsqlConnection connection, NpgsqlTransaction? tx, Guid tenantId, Guid[] itemIds, CancellationToken cancellationToken)
    {
        var combos = new Dictionary<Guid, List<ComboItemDto>>();
        if (!(await MenuExtrasSql.ForAsync(connection, tx, cancellationToken)).Applied) return combos;

        await using var cmd = new NpgsqlCommand("""
            SELECT part.combo_id, part.menu_item_id, dish.name, part.variant_id, variant.name, part.quantity
            FROM public.menu_combo_items part
            JOIN public.menu_items dish ON dish.id = part.menu_item_id
            LEFT JOIN public.menu_item_variants variant ON variant.id = part.variant_id
            WHERE part.tenant_id = @tenantId AND part.combo_id = ANY(@itemIds)
            ORDER BY part.sort_order, dish.name
            """, connection, tx);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.AddWithValue("itemIds", itemIds);
        await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
        {
            if (!combos.TryGetValue(reader.GetGuid(0), out var contents)) combos[reader.GetGuid(0)] = contents = [];
            contents.Add(new ComboItemDto(reader.GetGuid(1), reader.GetString(2),
                reader.IsDBNull(3) ? null : reader.GetGuid(3), reader.IsDBNull(4) ? null : reader.GetString(4), reader.GetInt32(5)));
        }
        return combos;
    }

    /// <summary>Links a dish's group to a shared one, adding the group when the dish has none yet, and copies the shared add-ons in.</summary>
    private static async Task SaveSharedGroupOnDishAsync(
        NpgsqlConnection connection, NpgsqlTransaction tx, MenuExtrasSql extras, Guid tenantId, Guid itemId,
        UpsertModifierGroupRequest group, Guid sharedGroupId, CancellationToken cancellationToken)
    {
        if (!extras.Applied) throw new MenuExtrasUnavailableException();

        await using (var cmd = new NpgsqlCommand(group.Id is null
            ? """
              INSERT INTO public.modifier_groups (tenant_id, menu_item_id, name, min_selections, max_selections, sort_order, shared_group_id)
              SELECT @tenantId, @itemId, name, min_selections, max_selections, @sortOrder, id
              FROM public.shared_addon_groups WHERE id = @sharedGroupId AND tenant_id = @tenantId
              """
            : """
              UPDATE public.modifier_groups SET sort_order = @sortOrder, shared_group_id = @sharedGroupId
              WHERE id = @groupId AND menu_item_id = @itemId
                AND EXISTS (SELECT 1 FROM public.shared_addon_groups WHERE id = @sharedGroupId AND tenant_id = @tenantId)
              """, connection, tx))
        {
            cmd.Parameters.AddWithValue("tenantId", tenantId);
            cmd.Parameters.AddWithValue("itemId", itemId);
            cmd.Parameters.AddWithValue("sharedGroupId", sharedGroupId);
            cmd.Parameters.AddWithValue("sortOrder", group.SortOrder);
            if (group.Id is Guid groupId) cmd.Parameters.AddWithValue("groupId", groupId);
            try
            {
                if (await cmd.ExecuteNonQueryAsync(cancellationToken) == 0) throw new SharedAddonGroupMissingException();
            }
            catch (PostgresException ex) when (ex.ConstraintName == "uq_modifier_groups_shared")
            {
                // The dish got this group in another window.
                throw new CatalogIdentityException();
            }
        }
        await SharedAddonCopies.UpdateAsync(connection, tx, sharedGroupId, itemId, cancellationToken);
    }

    private static async Task MakeOwnGroupAsync(NpgsqlConnection connection, NpgsqlTransaction tx, Guid groupId, CancellationToken cancellationToken)
    {
        await using var cmd = new NpgsqlCommand("""
            WITH freed AS (
                UPDATE public.modifier_groups SET shared_group_id = NULL WHERE id = @groupId AND shared_group_id IS NOT NULL
            )
            UPDATE public.modifier_options SET shared_option_id = NULL WHERE modifier_group_id = @groupId AND shared_option_id IS NOT NULL
            """, connection, tx);
        cmd.Parameters.AddWithValue("groupId", groupId);
        await cmd.ExecuteNonQueryAsync(cancellationToken);
    }
}
