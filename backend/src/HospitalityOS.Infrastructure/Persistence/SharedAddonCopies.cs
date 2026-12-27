using Npgsql;
using NpgsqlTypes;

namespace HospitalityOS.Infrastructure.Persistence;

/// <summary>
/// Writes a shared add-on group to the copy on each dish that offers it. Options keep their ids, so an outlet's own price for one stays.
/// </summary>
internal static class SharedAddonCopies
{
    /// <summary>Pass a dish to update only its copy.</summary>
    public static async Task UpdateAsync(
        NpgsqlConnection connection, NpgsqlTransaction tx, Guid sharedGroupId, Guid? dishId, CancellationToken ct)
    {
        await using var batch = new NpgsqlBatch(connection, tx);
        foreach (var sql in Steps)
        {
            var step = new NpgsqlBatchCommand(sql);
            step.Parameters.AddWithValue("shared", sharedGroupId);
            step.Parameters.Add(new NpgsqlParameter("dish", NpgsqlDbType.Uuid) { Value = (object?)dishId ?? DBNull.Value });
            batch.BatchCommands.Add(step);
        }
        await batch.ExecuteNonQueryAsync(ct);
    }

    private static readonly string[] Steps =
    [
        """
        UPDATE public.modifier_groups copy
        SET name = shared.name, min_selections = shared.min_selections, max_selections = shared.max_selections
        FROM public.shared_addon_groups shared
        WHERE shared.id = @shared AND copy.shared_group_id = shared.id AND (@dish IS NULL OR copy.menu_item_id = @dish)
          AND (copy.name, copy.min_selections, copy.max_selections) IS DISTINCT FROM (shared.name, shared.min_selections, shared.max_selections)
        """,
        """
        DELETE FROM public.modifier_options option USING public.modifier_groups copy
        WHERE copy.id = option.modifier_group_id AND copy.shared_group_id = @shared AND (@dish IS NULL OR copy.menu_item_id = @dish)
          AND NOT EXISTS (SELECT 1 FROM public.shared_addon_options shared
              WHERE shared.id = option.shared_option_id AND shared.shared_group_id = copy.shared_group_id)
        """,
        """
        UPDATE public.modifier_options option
        SET name = shared.name, price = shared.price, dietary_type = shared.dietary_type,
            is_available = shared.is_available, sort_order = shared.sort_order
        FROM public.shared_addon_options shared, public.modifier_groups copy
        WHERE copy.shared_group_id = @shared AND (@dish IS NULL OR copy.menu_item_id = @dish)
          AND option.modifier_group_id = copy.id AND shared.id = option.shared_option_id
          AND (option.name, option.price, option.dietary_type, option.is_available, option.sort_order)
            IS DISTINCT FROM (shared.name, shared.price, shared.dietary_type, shared.is_available, shared.sort_order)
        """,
        """
        INSERT INTO public.modifier_options (tenant_id, modifier_group_id, name, price, dietary_type, is_available, sort_order, shared_option_id)
        SELECT shared.tenant_id, copy.id, shared.name, shared.price, shared.dietary_type, shared.is_available, shared.sort_order, shared.id
        FROM public.modifier_groups copy JOIN public.shared_addon_options shared ON shared.shared_group_id = copy.shared_group_id
        WHERE copy.shared_group_id = @shared AND (@dish IS NULL OR copy.menu_item_id = @dish)
          AND NOT EXISTS (SELECT 1 FROM public.modifier_options option
              WHERE option.modifier_group_id = copy.id AND option.shared_option_id = shared.id)
        """
    ];
}
