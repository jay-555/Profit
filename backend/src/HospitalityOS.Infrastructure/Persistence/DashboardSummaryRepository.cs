using HospitalityOS.Application.Abstractions.Reports;
using Microsoft.Extensions.Configuration;
using Npgsql;
using NpgsqlTypes;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed class DashboardSummaryRepository(IConfiguration configuration) : IDashboardSummaryRepository
{
    public static bool MissingBillingRelation(PostgresException exception) =>
        exception.SqlState == PostgresErrorCodes.UndefinedTable
        && exception.MessageText.Contains("restaurant_bill", StringComparison.Ordinal);

    private string ConnectionString =>
        configuration.GetConnectionString("DefaultConnection")
        ?? throw new InvalidOperationException("DefaultConnection required.");

    public async Task<DashboardSummaryDto> GetSummaryAsync(
        Guid tenantId,
        Guid? outletId,
        IReadOnlyList<Guid>? allowedOutletIds = null,
        CancellationToken ct = default)
    {
        if (allowedOutletIds is { Count: 0 })
        {
            return new DashboardSummaryDto(
                outletId, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
                Array.Empty<DashboardHourlyPointDto>(),
                Array.Empty<DashboardTenderMixDto>(),
                Array.Empty<DashboardLiveTicketDto>());
        }

        await using var db = new NpgsqlConnection(ConnectionString);
        await db.OpenAsync(ct);

        var allowedArr = allowedOutletIds?.ToArray();

        NpgsqlCommand Cmd(string sql)
        {
            var cmd = new NpgsqlCommand(sql, db);
            cmd.Parameters.AddWithValue("tenant", tenantId);
            cmd.Parameters.Add(new NpgsqlParameter("outlet", NpgsqlDbType.Uuid) { Value = (object?)outletId ?? DBNull.Value });
            cmd.Parameters.Add(new NpgsqlParameter("allowed", NpgsqlDbType.Array | NpgsqlDbType.Uuid) { Value = (object?)allowedArr ?? DBNull.Value });
            return cmd;
        }

        const string scopeFilter = "tenant_id = @tenant AND (@outlet IS NULL OR outlet_id = @outlet) AND (@allowed IS NULL OR outlet_id = ANY(@allowed))";
        // Keep the indexed timestamp columns bare. Both boundaries are midnight in the restaurant's time zone.
        const string todayStart = "((now() AT TIME ZONE 'Asia/Kolkata')::date::timestamp AT TIME ZONE 'Asia/Kolkata')";
        const string tomorrowStart = "(((now() AT TIME ZONE 'Asia/Kolkata')::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')";

        long grossRevenueMinor = 0;
        var ticketCount = 0;
        var hourlyPace = new List<DashboardHourlyPointDto>();
        var tenderMix = new List<DashboardTenderMixDto>();
        var billingReady = true;

        try
        {
            // The hourly buckets cover exactly the same bills as the daily totals.
            await using (var cmd = Cmd($"""
                SELECT EXTRACT(HOUR FROM (issued_at AT TIME ZONE 'Asia/Kolkata'))::int AS hr,
                       COALESCE(SUM(total_minor), 0)::bigint,
                       COUNT(*)::int
                FROM public.restaurant_bills
                WHERE {scopeFilter} AND superseded_at IS NULL
                  AND issued_at >= {todayStart} AND issued_at < {tomorrowStart}
                GROUP BY hr
                ORDER BY hr
                """))
            await using (var rd = await cmd.ExecuteReaderAsync(ct))
            {
                while (await rd.ReadAsync(ct))
                {
                    var revenue = rd.GetInt64(1);
                    var count = rd.GetInt32(2);
                    grossRevenueMinor = checked(grossRevenueMinor + revenue);
                    ticketCount = checked(ticketCount + count);
                    hourlyPace.Add(new DashboardHourlyPointDto(rd.GetInt32(0), revenue, count));
                }
            }

            await using (var cmd = Cmd($"""
                SELECT p.method, COALESCE(SUM(p.amount_minor), 0)::bigint, COUNT(*)::int
                FROM public.restaurant_bill_payments p
                WHERE p.tenant_id = @tenant
                  AND (@outlet IS NULL OR p.outlet_id = @outlet)
                  AND (@allowed IS NULL OR p.outlet_id = ANY(@allowed))
                  AND p.recorded_at >= {todayStart} AND p.recorded_at < {tomorrowStart}
                GROUP BY p.method
                ORDER BY 2 DESC
                """))
            await using (var rd = await cmd.ExecuteReaderAsync(ct))
            {
                while (await rd.ReadAsync(ct))
                {
                    tenderMix.Add(new DashboardTenderMixDto(rd.GetString(0), rd.GetInt64(1), rd.GetInt32(2)));
                }
            }
        }
        catch (PostgresException ex) when (MissingBillingRelation(ex))
        {
            billingReady = false;
        }

        var avgTicketMinor = ticketCount > 0 ? grossRevenueMinor / ticketCount : 0;

        // Independent aggregates share one snapshot and one round trip. Joining the source rows
        // directly would multiply table, visit and stock counts.
        int totalTables, occupiedTables, openSessions, totalGuests, repeatGuests, lowStockCount, pendingKotCount;
        bool takeawayReady;
        await using (var cmd = Cmd($"""
            WITH visits AS (
                SELECT customer_id, COUNT(*) AS visit_count
                FROM public.dining_session_customers
                WHERE {scopeFilter}
                GROUP BY customer_id
            ), guests AS (
                SELECT COUNT(customer_id)::int AS total, COUNT(*) FILTER (WHERE visit_count > 1)::int AS repeat_count
                FROM visits
            ), tables AS (
                SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE status = 'occupied')::int AS occupied
                FROM public.live_dining_tables WHERE {scopeFilter}
            )
            SELECT tables.total, tables.occupied,
                (SELECT COUNT(*)::int FROM public.dining_sessions WHERE {scopeFilter} AND closed_at IS NULL),
                guests.total, guests.repeat_count,
                (SELECT COUNT(*)::int
                 FROM public.outlet_inventory_balances b
                 JOIN public.inventory_items i ON i.id = b.inventory_item_id AND i.tenant_id = b.tenant_id
                 WHERE b.tenant_id = @tenant
                   AND (@outlet IS NULL OR b.outlet_id = @outlet)
                   AND (@allowed IS NULL OR b.outlet_id = ANY(@allowed))
                   AND i.is_active
                   AND (b.quantity_on_hand <= b.reorder_point OR (b.reorder_point = 0 AND b.par_level > 0 AND b.quantity_on_hand <= 0))),
                (SELECT COUNT(*)::int FROM public.restaurant_kot_tickets
                 WHERE {scopeFilter} AND status IN ('queued', 'preparing', 'ready')),
                EXISTS(SELECT 1 FROM information_schema.columns
                       WHERE table_schema = 'public' AND table_name = 'dining_sessions' AND column_name = 'service_mode')
            FROM tables CROSS JOIN guests
            """))
        await using (var rd = await cmd.ExecuteReaderAsync(ct))
        {
            await rd.ReadAsync(ct);
            totalTables = rd.GetInt32(0);
            occupiedTables = rd.GetInt32(1);
            openSessions = rd.GetInt32(2);
            totalGuests = rd.GetInt32(3);
            repeatGuests = rd.GetInt32(4);
            lowStockCount = rd.GetInt32(5);
            pendingKotCount = rd.GetInt32(6);
            takeawayReady = rd.GetBoolean(7);
        }

        var liveTickets = new List<DashboardLiveTicketDto>();
        {
            var estimatedTotal = """
                (
                    SELECT COALESCE(SUM((oi.unit_price * oi.quantity * 100)::bigint), 0)::bigint
                    FROM public.restaurant_order_items oi
                    WHERE oi.order_id = o.id AND oi.voided_at IS NULL
                )
                """;
            // Takeaway orders have no table; show their token instead so they still appear in open orders.
            var placeLabel = takeawayReady ? "COALESCE(dt.label, CASE WHEN ds.service_mode='delivery' THEN 'Delivery ' ELSE 'Token ' END || ds.token_number::text)" : "dt.label";
            var tableJoin = takeawayReady ? "LEFT JOIN" : "JOIN";
            var ticketTotal = billingReady ? $"COALESCE(b.total_minor, {estimatedTotal})" : estimatedTotal;
            var billJoin = billingReady
                ? "LEFT JOIN public.restaurant_bills b ON b.order_id = o.id AND b.tenant_id = o.tenant_id AND b.outlet_id = o.outlet_id"
                : "";
            await using (var cmd = Cmd($"""
                SELECT o.id, o.session_id, o.outlet_id, outl.name, {placeLabel}, o.status,
                       (SELECT CASE
                            WHEN bool_or(k.status = 'preparing') THEN 'preparing'
                            WHEN bool_or(k.status = 'queued') THEN 'queued'
                            WHEN bool_or(k.status = 'ready') THEN 'ready'
                            WHEN bool_or(k.status = 'served') THEN 'served'
                            ELSE 'none'
                        END FROM public.restaurant_kot_tickets k WHERE k.order_id = o.id) AS kot_status,
                       {ticketTotal} AS est_total_minor,
                       (SELECT COALESCE(SUM(oi.quantity), 0)::int FROM public.restaurant_order_items oi WHERE oi.order_id = o.id AND oi.voided_at IS NULL) AS item_count,
                       o.created_at
                FROM public.restaurant_orders o
                JOIN public.outlets outl ON outl.id = o.outlet_id AND outl.tenant_id = o.tenant_id
                JOIN public.dining_sessions ds ON ds.id = o.session_id AND ds.tenant_id = o.tenant_id AND ds.outlet_id = o.outlet_id
                {tableJoin} public.dining_tables dt ON dt.id = ds.table_id AND dt.outlet_id = ds.outlet_id
                {billJoin}
                WHERE o.tenant_id = @tenant
                  AND (@outlet IS NULL OR o.outlet_id = @outlet)
                  AND (@allowed IS NULL OR o.outlet_id = ANY(@allowed))
                  AND o.status IN ('draft', 'confirmed')
                ORDER BY o.created_at DESC
                LIMIT 10
                """))
            await using (var rd = await cmd.ExecuteReaderAsync(ct))
            {
                while (await rd.ReadAsync(ct))
                {
                    liveTickets.Add(new DashboardLiveTicketDto(
                        rd.GetGuid(0),
                        rd.GetGuid(1),
                        rd.GetGuid(2),
                        rd.GetString(3),
                        rd.GetString(4),
                        rd.GetString(5),
                        rd.GetString(6),
                        rd.GetInt64(7),
                        rd.GetInt32(8),
                        rd.GetFieldValue<DateTimeOffset>(9)));
                }
            }
        }

        return new DashboardSummaryDto(
            outletId,
            grossRevenueMinor,
            ticketCount,
            avgTicketMinor,
            occupiedTables,
            totalTables,
            openSessions,
            repeatGuests,
            totalGuests,
            lowStockCount,
            pendingKotCount,
            hourlyPace,
            tenderMix,
            liveTickets);
    }
}
