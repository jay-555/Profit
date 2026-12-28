using System.Collections.Concurrent;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

/// <summary>
/// What area prices, timed menus and combos add to a query about dish m (public.menu_items) at @tenant and @outlet.
/// Every part answers as if there were none until 20261231000007_menu_extras.sql is applied.
/// </summary>
internal sealed class MenuExtrasSql(bool applied)
{
    /// <summary>The order item modifier that holds a packing charge names the dish itself as its add-on.</summary>
    public const string PackingGroup = "Packing";
    public const string PackingName = "Packing charge";

    /// <summary>What packing one of dish m costs. to_jsonb reads the column by name, so a database without it answers 0.</summary>
    public const string PackingCharge = "coalesce((to_jsonb(m)->>'packing_charge')::numeric,0)";

    // Remembered only once the update is in: it is never taken out again, and until then each query asks.
    private static readonly ConcurrentDictionary<string, bool> Updated = new();

    public bool Applied => applied;

    public static async Task<MenuExtrasSql> ForAsync(NpgsqlConnection connection, NpgsqlTransaction? transaction, CancellationToken ct)
    {
        var database = $"{connection.Host}:{connection.Port}/{connection.Database}";
        if (Updated.ContainsKey(database)) return new(true);
        await using var check = new NpgsqlCommand("SELECT to_regclass('public.menu_combo_items') IS NOT NULL", connection, transaction);
        var found = await check.ExecuteScalarAsync(ct) is true;
        if (found) Updated[database] = true;
        return new(found);
    }

    /// <summary>
    /// True while one of the dish's timed menus is on, or it has none, and everything in a combo can be sold.
    /// Reads public.menu_item_variants, so OutletPricingSql can put this outlet's own sizes in its place.
    /// </summary>
    public string OnSale => applied ? $"({ServedNow} AND {ComboComplete})" : "true";

    public string ServedNow => applied
        ? """
          (NOT EXISTS(SELECT 1 FROM public.timed_menu_items ti WHERE ti.menu_item_id=m.id)
            OR EXISTS(SELECT 1 FROM public.timed_menu_items ti JOIN public.timed_menus tm ON tm.id=ti.timed_menu_id
                JOIN public.tenants tz ON tz.id=tm.tenant_id
                WHERE ti.menu_item_id=m.id
                  AND hospitality_private.timed_menu_is_on(tm.days,tm.starts_at,tm.ends_at,now() AT TIME ZONE tz.timezone)))
          """
        : "true";

    public string ComboComplete => applied
        ? """
          NOT EXISTS(SELECT 1 FROM public.menu_combo_items ci
            JOIN public.menu_items part ON part.id=ci.menu_item_id
            LEFT JOIN public.outlet_menu_items po ON po.menu_item_id=part.id AND po.tenant_id=part.tenant_id AND po.outlet_id=@outlet
            LEFT JOIN public.menu_item_variants pv ON pv.id=ci.variant_id
            WHERE ci.combo_id=m.id AND (part.archived_at IS NOT NULL OR NOT part.is_available
              OR NOT coalesce(po.is_enabled,true) OR NOT coalesce(po.is_available,true)
              OR (ci.variant_id IS NOT NULL AND NOT coalesce(pv.is_available,false))))
          """
        : "true";

    /// <summary>The price of dish m, or of its size, in an area. Null when the area has none of its own.</summary>
    public string AreaPrice(string area, string variant) => applied
        ? $"(SELECT ap.price FROM public.area_menu_prices ap WHERE ap.area_id={area} AND ap.menu_item_id=m.id AND ap.variant_id IS NOT DISTINCT FROM {variant})"
        : "NULL::numeric";

    /// <summary>The area of the table that the visit of @order sits at. With joined tables, that of the first one.</summary>
    public const string AreaOfOrder = """
        (SELECT seat.area_id FROM public.restaurant_orders placed
          JOIN public.dining_session_table_assignments sits ON sits.session_id=placed.session_id AND sits.released_at IS NULL
          JOIN public.dining_tables seat ON seat.id=sits.table_id
          WHERE placed.id=@order ORDER BY sits.assigned_at,sits.id LIMIT 1)
        """;

    /// <summary>
    /// True when the visit of @order is packed: takeaway or delivery. Swiggy and Zomato collect their own packing charge; their
    /// visit is opened under the online order's id, which is also its first round, and names its channel once accepted.
    /// </summary>
    public const string PackedOrder = """
        EXISTS(SELECT 1 FROM public.restaurant_orders placed JOIN public.dining_sessions visit ON visit.id=placed.session_id
          WHERE placed.id=@order AND to_jsonb(visit)->>'service_mode' IN ('takeaway','delivery')
            AND to_jsonb(visit)->>'channel' IS NULL AND to_jsonb(visit)->>'opening_operation_id' IS DISTINCT FROM placed.id::text)
        """;
}
