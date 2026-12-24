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
        const string istTodayBills = "(issued_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date AND superseded_at IS NULL";

        long grossRevenueMinor = 0;
        var ticketCount = 0;
        var hourlyPace = new List<DashboardHourlyPointDto>();
        var tenderMix = new List<DashboardTenderMixDto>();
        var billingReady = true;

        try
        {
            await using (var cmd = Cmd($"""
                SELECT COALESCE(SUM(total_minor), 0)::bigint, COUNT(*)::int
                FROM public.restaurant_bills
                WHERE {scopeFilter} AND {istTodayBills}
                """))
            await using (var rd = await cmd.ExecuteReaderAsync(ct))
            {
                if (await rd.ReadAsync(ct))
                {
                    grossRevenueMinor = rd.GetInt64(0);
                    ticketCount = rd.GetInt32(1);
                }
            }

            await using (var cmd = Cmd($"""
                SELECT EXTRACT(HOUR FROM (issued_at AT TIME ZONE 'Asia/Kolkata'))::int AS hr,
                       COALESCE(SUM(total_minor), 0)::bigint,
                       COUNT(*)::int
                FROM public.restaurant_bills
                WHERE {scopeFilter} AND {istTodayBills}
                GROUP BY hr
                ORDER BY hr
                """))
            await using (var rd = await cmd.ExecuteReaderAsync(ct))
            {
                while (await rd.ReadAsync(ct))
                {
                    hourlyPace.Add(new DashboardHourlyPointDto(rd.GetInt32(0), rd.GetInt64(1), rd.GetInt32(2)));
                }
            }

            await using (var cmd = Cmd($"""
                SELECT p.method, COALESCE(SUM(p.amount_minor), 0)::bigint, COUNT(*)::int
                FROM public.restaurant_bill_payments p
                WHERE p.tenant_id = @tenant
                  AND (@outlet IS NULL OR p.outlet_id = @outlet)
                  AND (@allowed IS NULL OR p.outlet_id = ANY(@allowed))
                  AND (p.recorded_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date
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

        var totalTables = 0;
        var occupiedTables = 0;
        var openSessions = 0;
        {
            await using (var cmd = Cmd($"""
                SELECT COUNT(*)::int,
                       COUNT(*) FILTER (WHERE status = 'occupied')::int
                FROM public.live_dining_tables
                WHERE {scopeFilter}
                """))
            await using (var rd = await cmd.ExecuteReaderAsync(ct))
            {
                if (await rd.ReadAsync(ct))
                {
                    totalTables = rd.GetInt32(0);
                    occupiedTables = rd.GetInt32(1);
                }
            }

            await using (var cmd = Cmd($"""
                SELECT COUNT(*)::int
                FROM public.dining_sessions
                WHERE {scopeFilter} AND closed_at IS NULL
                """))
            {
                openSessions = (int)(await cmd.ExecuteScalarAsync(ct) ?? 0);
            }
        }

        var totalGuests = 0;
        var repeatGuests = 0;
        {
            await using var cmd = new NpgsqlCommand("""
                SELECT COUNT(DISTINCT sc.customer_id)::int,
                       COUNT(*) FILTER (WHERE c_visits > 1)::int
                FROM (
                    SELECT customer_id, COUNT(*)::int AS c_visits
                    FROM public.dining_session_customers
                    WHERE tenant_id = @tenant
                      AND (@outlet IS NULL OR outlet_id = @outlet)
                      AND (@allowed IS NULL OR outlet_id = ANY(@allowed))
                    GROUP BY customer_id
                ) sc
                """, db);
            cmd.Parameters.AddWithValue("tenant", tenantId);
            cmd.Parameters.Add(new NpgsqlParameter("outlet", NpgsqlDbType.Uuid) { Value = (object?)outletId ?? DBNull.Value });
            cmd.Parameters.Add(new NpgsqlParameter("allowed", NpgsqlDbType.Array | NpgsqlDbType.Uuid) { Value = (object?)allowedArr ?? DBNull.Value });
            await using var rd = await cmd.ExecuteReaderAsync(ct);
            if (await rd.ReadAsync(ct))
            {
                totalGuests = rd.GetInt32(0);
                repeatGuests = rd.GetInt32(1);
            }
        }

        var lowStockCount = 0;
        {
            await using var cmd = Cmd($"""
                SELECT COUNT(*)::int
                FROM public.outlet_inventory_balances b
                JOIN public.inventory_items i ON i.id = b.inventory_item_id AND i.tenant_id = b.tenant_id
                WHERE b.tenant_id = @tenant
                  AND (@outlet IS NULL OR b.outlet_id = @outlet)
                  AND (@allowed IS NULL OR b.outlet_id = ANY(@allowed))
                  AND i.is_active
                  AND (b.quantity_on_hand <= b.reorder_point OR (b.reorder_point = 0 AND b.par_level > 0 AND b.quantity_on_hand <= 0))
                """);
            lowStockCount = (int)(await cmd.ExecuteScalarAsync(ct) ?? 0);
        }

        var pendingKotCount = 0;
        var liveTickets = new List<DashboardLiveTicketDto>();
        {
            await using (var cmd = Cmd($"""
                SELECT COUNT(*)::int
                FROM public.restaurant_kot_tickets
                WHERE {scopeFilter} AND status IN ('queued', 'preparing', 'ready')
                """))
            {
                pendingKotCount = (int)(await cmd.ExecuteScalarAsync(ct) ?? 0);
            }

            var estimatedTotal = """
                (
                    SELECT COALESCE(SUM((oi.unit_price * oi.quantity * 100)::bigint), 0)::bigint
                    FROM public.restaurant_order_items oi
                    WHERE oi.order_id = o.id AND oi.voided_at IS NULL
                )
                """;
            bool takeawayReady;
            await using (var probe = Cmd("SELECT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='dining_sessions' AND column_name='service_mode')"))
                takeawayReady = await probe.ExecuteScalarAsync(ct) is true;
            // Takeaway orders have no table; show their token instead so they still appear in open orders.
            var placeLabel = takeawayReady ? "COALESCE(dt.label, CASE WHEN ds.service_mode='delivery' THEN 'Delivery ' ELSE 'Token ' END || ds.token_number::text)" : "dt.label";
            var tableJoin = takeawayReady ? "LEFT JOIN" : "JOIN";
            var ticketTotal = billingReady ? $"COALESCE(b.total_minor, {estimatedTotal})" : estimatedTotal;
            var billJoin = billingReady
                ? "LEFT JOIN public.restaurant_bills b ON b.order_id = o.id AND b.tenant_id = o.tenant_id AND b.outlet_id = o.outlet_id"
                : "";
            await using (var cmd = Cmd($"""
                SELECT o.id, o.session_id, o.outlet_id, outl.name, {placeLabel}, o.status,
                       COALESCE((
                           SELECT CASE
                               WHEN EXISTS (SELECT 1 FROM public.restaurant_kot_tickets k WHERE k.order_id = o.id AND k.status = 'preparing') THEN 'preparing'
                               WHEN EXISTS (SELECT 1 FROM public.restaurant_kot_tickets k WHERE k.order_id = o.id AND k.status = 'queued') THEN 'queued'
                               WHEN EXISTS (SELECT 1 FROM public.restaurant_kot_tickets k WHERE k.order_id = o.id AND k.status = 'ready') THEN 'ready'
                               WHEN EXISTS (SELECT 1 FROM public.restaurant_kot_tickets k WHERE k.order_id = o.id AND k.status = 'served') THEN 'served'
                               ELSE 'none'
                           END
                       ), 'none') AS kot_status,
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
