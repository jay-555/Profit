using HospitalityOS.Application.Abstractions.Menu;
using HospitalityOS.Application.DTOs.Menu;
using Npgsql;
using NpgsqlTypes;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed class MenuExtrasRepository(IDbConnectionFactory connectionFactory) : IMenuExtrasRepository
{
    public async Task<IReadOnlyList<SharedAddonGroupDto>> GetSharedAddonGroupsAsync(Guid tenantId, CancellationToken cancellationToken = default)
    {
        await using var connection = await OpenAsync(cancellationToken);
        return await LoadGroupsAsync(connection, tenantId, null, cancellationToken);
    }

    public async Task<SharedAddonGroupDto?> SaveSharedAddonGroupAsync(
        Guid tenantId, Guid? id, SaveSharedAddonGroupRequest request, CancellationToken cancellationToken = default)
    {
        await using var connection = await OpenAsync(cancellationToken);
        await using var tx = await connection.BeginNamedTransactionAsync(cancellationToken);
        await CatalogTransactionLock.Acquire(connection, tx, tenantId, cancellationToken);
        var groupId = id ?? Guid.NewGuid();
        await using (var group = Command(connection, tx, id is null
            ? """
              INSERT INTO public.shared_addon_groups (id, tenant_id, name, min_selections, max_selections)
              VALUES (@id, @tenantId, @name, @min, @max)
              """
            : """
              UPDATE public.shared_addon_groups SET name = @name, min_selections = @min, max_selections = @max, updated_at = now()
              WHERE id = @id AND tenant_id = @tenantId
              """, tenantId, ("id", groupId), ("name", request.Name), ("min", request.MinSelections), ("max", request.MaxSelections)))
        {
            if (await group.ExecuteNonQueryAsync(cancellationToken) == 0) return null;
        }

        await SaveOptionsAsync(connection, tx, tenantId, groupId, request.Options ?? [], cancellationToken);
        if (request.DishIds is { } dishIds) await SaveDishesOfGroupAsync(connection, tx, tenantId, groupId, dishIds, cancellationToken);
        await SharedAddonCopies.UpdateAsync(connection, tx, groupId, null, cancellationToken);
        await tx.CommitAsync(cancellationToken);
        return (await LoadGroupsAsync(connection, tenantId, groupId, cancellationToken)).SingleOrDefault();
    }

    public Task<bool> DeleteSharedAddonGroupAsync(Guid tenantId, Guid id, CancellationToken cancellationToken = default) =>
        DeleteAsync("DELETE FROM public.shared_addon_groups WHERE id = @id AND tenant_id = @tenantId", tenantId, id, cancellationToken);

    public async Task<IReadOnlyList<TimedMenuDto>> GetTimedMenusAsync(Guid tenantId, CancellationToken cancellationToken = default)
    {
        await using var connection = await OpenAsync(cancellationToken);
        return await LoadTimedMenusAsync(connection, tenantId, null, cancellationToken);
    }

    public async Task<TimedMenuDto?> SaveTimedMenuAsync(
        Guid tenantId, Guid? id, SaveTimedMenuRequest request, CancellationToken cancellationToken = default)
    {
        await using var connection = await OpenAsync(cancellationToken);
        await using var tx = await connection.BeginNamedTransactionAsync(cancellationToken);
        await CatalogTransactionLock.Acquire(connection, tx, tenantId, cancellationToken);
        var menuId = id ?? Guid.NewGuid();
        await using (var menu = Command(connection, tx, id is null
            ? """
              INSERT INTO public.timed_menus (id, tenant_id, name, days, starts_at, ends_at)
              VALUES (@id, @tenantId, @name, @days, @startsAt, @endsAt)
              """
            : """
              UPDATE public.timed_menus SET name = @name, days = @days, starts_at = @startsAt, ends_at = @endsAt, updated_at = now()
              WHERE id = @id AND tenant_id = @tenantId
              """, tenantId, ("id", menuId), ("name", request.Name), ("days", request.Days!.Select(day => (short)day).ToArray()),
            ("startsAt", request.StartsAt), ("endsAt", request.EndsAt)))
        {
            if (await menu.ExecuteNonQueryAsync(cancellationToken) == 0) return null;
        }

        await using (var dishes = Command(connection, tx, """
            WITH gone AS (
                DELETE FROM public.timed_menu_items WHERE timed_menu_id = @id AND NOT (menu_item_id = ANY(@dishIds))
            )
            INSERT INTO public.timed_menu_items (timed_menu_id, menu_item_id, tenant_id)
            SELECT @id, m.id, @tenantId FROM public.menu_items m WHERE m.tenant_id = @tenantId AND m.id = ANY(@dishIds)
            ON CONFLICT DO NOTHING
            """, tenantId, ("id", menuId), ("dishIds", request.DishIds!.ToArray())))
        {
            await dishes.ExecuteNonQueryAsync(cancellationToken);
        }
        await tx.CommitAsync(cancellationToken);
        return (await LoadTimedMenusAsync(connection, tenantId, menuId, cancellationToken)).SingleOrDefault();
    }

    public Task<bool> DeleteTimedMenuAsync(Guid tenantId, Guid id, CancellationToken cancellationToken = default) =>
        DeleteAsync("DELETE FROM public.timed_menus WHERE id = @id AND tenant_id = @tenantId", tenantId, id, cancellationToken);

    public async Task<bool> TimeZoneWorksAsync(Guid tenantId, CancellationToken cancellationToken = default)
    {
        await using var connection = await OpenAsync(cancellationToken);
        await using var cmd = Command(connection, null, "SELECT now() AT TIME ZONE timezone FROM public.tenants WHERE id = @tenantId", tenantId);
        try
        {
            await cmd.ExecuteScalarAsync(cancellationToken);
            return true;
        }
        catch (PostgresException ex) when (ex.SqlState == PostgresErrorCodes.InvalidParameterValue)
        {
            return false;
        }
    }

    public async Task<IReadOnlyList<AreaPricesDto>> GetAreaPricesAsync(Guid tenantId, CancellationToken cancellationToken = default)
    {
        await using var connection = await OpenAsync(cancellationToken);
        return await LoadAreaPricesAsync(connection, tenantId, null, cancellationToken);
    }

    public async Task<AreaPricesDto?> SaveAreaPricesAsync(
        Guid tenantId, Guid areaId, IReadOnlyList<AreaPriceDto> prices, CancellationToken cancellationToken = default)
    {
        await using var connection = await OpenAsync(cancellationToken);
        await using var tx = await connection.BeginNamedTransactionAsync(cancellationToken);
        await CatalogTransactionLock.Acquire(connection, tx, tenantId, cancellationToken);
        Guid outletId;
        await using (var area = Command(connection, tx, """
            SELECT area.outlet_id FROM public.dining_areas area JOIN public.outlets outlet ON outlet.id = area.outlet_id
            WHERE area.id = @areaId AND outlet.tenant_id = @tenantId
            """, tenantId, ("areaId", areaId)))
        {
            if (await area.ExecuteScalarAsync(cancellationToken) is not Guid found) return null;
            outletId = found;
        }

        // Only what differs is written, so the activity log names just the prices that changed.
        await using (var save = Command(connection, tx, """
            WITH wanted AS (
                SELECT dish_id, nullif(variant_id, '00000000-0000-0000-0000-000000000000') AS variant_id, price
                FROM unnest(@dishIds, @variantIds, @prices) AS w(dish_id, variant_id, price)
            ), gone AS (
                DELETE FROM public.area_menu_prices saved WHERE saved.area_id = @areaId AND saved.tenant_id = @tenantId
                  AND NOT EXISTS (SELECT 1 FROM wanted w WHERE w.dish_id = saved.menu_item_id AND w.variant_id IS NOT DISTINCT FROM saved.variant_id)
            ), kept AS (
                UPDATE public.area_menu_prices saved SET price = w.price FROM wanted w
                WHERE saved.area_id = @areaId AND saved.tenant_id = @tenantId
                  AND w.dish_id = saved.menu_item_id AND w.variant_id IS NOT DISTINCT FROM saved.variant_id AND w.price <> saved.price
            )
            INSERT INTO public.area_menu_prices (tenant_id, outlet_id, area_id, menu_item_id, variant_id, price)
            SELECT @tenantId, @outletId, @areaId, w.dish_id, w.variant_id, w.price FROM wanted w
            WHERE NOT EXISTS (SELECT 1 FROM public.area_menu_prices saved WHERE saved.area_id = @areaId
                AND saved.menu_item_id = w.dish_id AND saved.variant_id IS NOT DISTINCT FROM w.variant_id)
            """, tenantId, ("areaId", areaId), ("outletId", outletId),
            ("dishIds", prices.Select(price => price.MenuItemId).ToArray()),
            ("variantIds", prices.Select(price => price.VariantId ?? Guid.Empty).ToArray()),
            ("prices", prices.Select(price => price.Price).ToArray())))
        {
            await save.ExecuteNonQueryAsync(cancellationToken);
        }
        await tx.CommitAsync(cancellationToken);
        return (await LoadAreaPricesAsync(connection, tenantId, areaId, cancellationToken)).SingleOrDefault();
    }

    private async Task<NpgsqlConnection> OpenAsync(CancellationToken cancellationToken)
    {
        var connection = await connectionFactory.OpenConnectionAsync(cancellationToken);
        if ((await MenuExtrasSql.ForAsync(connection, null, cancellationToken)).Applied) return connection;
        await connection.DisposeAsync();
        throw new MenuExtrasUnavailableException();
    }

    private async Task<bool> DeleteAsync(string sql, Guid tenantId, Guid id, CancellationToken cancellationToken)
    {
        await using var connection = await OpenAsync(cancellationToken);
        await using var tx = await connection.BeginNamedTransactionAsync(cancellationToken);
        await CatalogTransactionLock.Acquire(connection, tx, tenantId, cancellationToken);
        await using var cmd = Command(connection, tx, sql, tenantId, ("id", id));
        var deleted = await cmd.ExecuteNonQueryAsync(cancellationToken) > 0;
        await tx.CommitAsync(cancellationToken);
        return deleted;
    }

    private static NpgsqlCommand Command(
        NpgsqlConnection connection, NpgsqlTransaction? tx, string sql, Guid tenantId, params (string Name, object Value)[] values)
    {
        var command = new NpgsqlCommand(sql, connection, tx);
        command.Parameters.AddWithValue("tenantId", tenantId);
        foreach (var (name, value) in values) command.Parameters.AddWithValue(name, value);
        return command;
    }

    /// <summary>Keeps the id of each option that stays, so the copies on dishes keep theirs.</summary>
    private static async Task SaveOptionsAsync(
        NpgsqlConnection connection, NpgsqlTransaction tx, Guid tenantId, Guid groupId,
        IReadOnlyList<UpsertModifierOptionRequest> options, CancellationToken cancellationToken)
    {
        await using var save = Command(connection, tx, """
            WITH wanted AS (
                SELECT * FROM unnest(@ids, @names, @prices, @diets, @available, @positions) AS w(id, name, price, diet, available, position)
            ), gone AS (
                DELETE FROM public.shared_addon_options saved WHERE saved.shared_group_id = @groupId AND NOT (saved.id = ANY(@ids))
            ), kept AS (
                UPDATE public.shared_addon_options saved
                SET name = w.name, price = w.price, dietary_type = w.diet, is_available = w.available, sort_order = w.position
                FROM wanted w WHERE saved.id = w.id AND saved.shared_group_id = @groupId
                  AND (saved.name, saved.price, saved.dietary_type, saved.is_available, saved.sort_order)
                    IS DISTINCT FROM (w.name, w.price, w.diet, w.available, w.position)
            )
            INSERT INTO public.shared_addon_options (tenant_id, shared_group_id, name, price, dietary_type, is_available, sort_order)
            SELECT @tenantId, @groupId, w.name, w.price, w.diet, w.available, w.position FROM wanted w
            WHERE NOT EXISTS (SELECT 1 FROM public.shared_addon_options saved WHERE saved.id = w.id AND saved.shared_group_id = @groupId)
            """, tenantId, ("groupId", groupId),
            ("ids", options.Select(option => option.Id ?? Guid.Empty).ToArray()),
            ("names", options.Select(option => option.Name).ToArray()),
            ("prices", options.Select(option => option.Price).ToArray()),
            ("diets", options.Select(option => option.DietaryType).ToArray()),
            ("available", options.Select(option => option.IsAvailable).ToArray()),
            ("positions", options.Select(option => option.SortOrder).ToArray()));
        await save.ExecuteNonQueryAsync(cancellationToken);
    }

    /// <summary>Adds the group after the add-ons a dish already has, and takes it off dishes that are no longer chosen.</summary>
    private static async Task SaveDishesOfGroupAsync(
        NpgsqlConnection connection, NpgsqlTransaction tx, Guid tenantId, Guid groupId, IReadOnlyList<Guid> dishIds, CancellationToken cancellationToken)
    {
        await using var save = Command(connection, tx, """
            WITH gone AS (
                DELETE FROM public.modifier_groups WHERE tenant_id = @tenantId AND shared_group_id = @groupId AND NOT (menu_item_id = ANY(@dishIds))
            )
            INSERT INTO public.modifier_groups (tenant_id, menu_item_id, name, min_selections, max_selections, sort_order, shared_group_id)
            SELECT @tenantId, m.id, shared.name, shared.min_selections, shared.max_selections,
                   coalesce((SELECT max(own.sort_order) + 1 FROM public.modifier_groups own WHERE own.menu_item_id = m.id), 0), shared.id
            FROM public.menu_items m CROSS JOIN public.shared_addon_groups shared
            WHERE m.tenant_id = @tenantId AND m.id = ANY(@dishIds) AND shared.id = @groupId
              AND NOT EXISTS (SELECT 1 FROM public.modifier_groups own WHERE own.menu_item_id = m.id AND own.shared_group_id = shared.id)
            """, tenantId, ("groupId", groupId), ("dishIds", dishIds.ToArray()));
        await save.ExecuteNonQueryAsync(cancellationToken);
    }

    private static async Task<IReadOnlyList<SharedAddonGroupDto>> LoadGroupsAsync(
        NpgsqlConnection connection, Guid tenantId, Guid? onlyId, CancellationToken cancellationToken)
    {
        var options = new Dictionary<Guid, List<SharedAddonOptionDto>>();
        await using (var cmd = Command(connection, null, """
            SELECT shared_group_id, id, name, price, dietary_type, is_available, sort_order
            FROM public.shared_addon_options WHERE tenant_id = @tenantId ORDER BY sort_order, name
            """, tenantId))
        await using (var reader = await cmd.ExecuteReaderAsync(cancellationToken))
            while (await reader.ReadAsync(cancellationToken))
            {
                if (!options.TryGetValue(reader.GetGuid(0), out var list)) options[reader.GetGuid(0)] = list = [];
                list.Add(new(reader.GetGuid(1), reader.GetString(2), reader.GetDecimal(3), reader.GetString(4), reader.GetBoolean(5), reader.GetInt32(6)));
            }

        var groups = new List<SharedAddonGroupDto>();
        await using (var cmd = Command(connection, null, """
            SELECT g.id, g.name, g.min_selections, g.max_selections,
                   coalesce((SELECT array_agg(copy.menu_item_id) FROM public.modifier_groups copy WHERE copy.shared_group_id = g.id), '{}')
            FROM public.shared_addon_groups g WHERE g.tenant_id = @tenantId AND (@id IS NULL OR g.id = @id) ORDER BY lower(g.name)
            """, tenantId))
        {
            cmd.Parameters.Add(OptionalId(onlyId));
            await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
                groups.Add(new(reader.GetGuid(0), reader.GetString(1), reader.GetInt32(2), reader.GetInt32(3),
                    options.GetValueOrDefault(reader.GetGuid(0), []), reader.GetFieldValue<Guid[]>(4)));
        }
        return groups;
    }

    private static async Task<IReadOnlyList<TimedMenuDto>> LoadTimedMenusAsync(
        NpgsqlConnection connection, Guid tenantId, Guid? onlyId, CancellationToken cancellationToken)
    {
        await using var cmd = Command(connection, null, """
            SELECT t.id, t.name, t.days, t.starts_at, t.ends_at,
                   hospitality_private.timed_menu_is_on(t.days, t.starts_at, t.ends_at, now() AT TIME ZONE r.timezone),
                   coalesce((SELECT array_agg(d.menu_item_id) FROM public.timed_menu_items d WHERE d.timed_menu_id = t.id), '{}')
            FROM public.timed_menus t JOIN public.tenants r ON r.id = t.tenant_id
            WHERE t.tenant_id = @tenantId AND (@id IS NULL OR t.id = @id) ORDER BY t.starts_at, lower(t.name)
            """, tenantId);
        cmd.Parameters.Add(OptionalId(onlyId));
        var menus = new List<TimedMenuDto>();
        await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
            menus.Add(new(reader.GetGuid(0), reader.GetString(1), reader.GetFieldValue<short[]>(2).Select(day => (int)day).ToArray(),
                reader.GetFieldValue<TimeOnly>(3), reader.GetFieldValue<TimeOnly>(4), reader.GetBoolean(5), reader.GetFieldValue<Guid[]>(6)));
        return menus;
    }

    private static async Task<IReadOnlyList<AreaPricesDto>> LoadAreaPricesAsync(
        NpgsqlConnection connection, Guid tenantId, Guid? onlyId, CancellationToken cancellationToken)
    {
        var prices = new Dictionary<Guid, List<AreaPriceDto>>();
        await using (var cmd = Command(connection, null,
            "SELECT area_id, menu_item_id, variant_id, price FROM public.area_menu_prices WHERE tenant_id = @tenantId", tenantId))
        await using (var reader = await cmd.ExecuteReaderAsync(cancellationToken))
            while (await reader.ReadAsync(cancellationToken))
            {
                if (!prices.TryGetValue(reader.GetGuid(0), out var list)) prices[reader.GetGuid(0)] = list = [];
                list.Add(new(reader.GetGuid(1), reader.IsDBNull(2) ? null : reader.GetGuid(2), reader.GetDecimal(3)));
            }

        var areas = new List<AreaPricesDto>();
        await using (var cmd = Command(connection, null, """
            SELECT area.id, area.name, outlet.id, outlet.name
            FROM public.dining_areas area JOIN public.outlets outlet ON outlet.id = area.outlet_id
            WHERE outlet.tenant_id = @tenantId AND (@id IS NULL OR area.id = @id) ORDER BY outlet.created_at, lower(area.name)
            """, tenantId))
        {
            cmd.Parameters.Add(OptionalId(onlyId));
            await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
                areas.Add(new(reader.GetGuid(0), reader.GetString(1), reader.GetGuid(2), reader.GetString(3), prices.GetValueOrDefault(reader.GetGuid(0), [])));
        }
        return areas;
    }

    private static NpgsqlParameter OptionalId(Guid? id) => new("id", NpgsqlDbType.Uuid) { Value = (object?)id ?? DBNull.Value };
}
