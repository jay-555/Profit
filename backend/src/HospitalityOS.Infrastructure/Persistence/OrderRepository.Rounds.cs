using HospitalityOS.Application.Abstractions.Tenancy;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed partial class OrderRepository
{
    private static async Task<OrderResult?> CheckNewRoundAsync(
        Func<string, NpgsqlCommand> sql, Guid sessionId, bool requireNoDraft, CancellationToken ct)
    {
        await using var mode = sql("""
            SELECT COALESCE(to_jsonb(s)->>'billing_mode','legacy')
            FROM public.dining_sessions s
            WHERE s.id=@session AND s.tenant_id=@tenant AND s.outlet_id=@outlet
            """);
        mode.Parameters.AddWithValue("session", sessionId);
        var consolidated = (await mode.ExecuteScalarAsync(ct)) as string == "session";

        if (consolidated)
        {
            await using var issued = sql("""
                SELECT EXISTS (SELECT FROM public.restaurant_bills b
                 WHERE b.tenant_id=@tenant AND b.outlet_id=@outlet AND b.session_id=@session AND b.superseded_at IS NULL)
                """);
            issued.Parameters.AddWithValue("session", sessionId);
            if (await issued.ExecuteScalarAsync(ct) is true)
                return new(409, Error: "This visit already has an invoice.", ConflictCode: "session_billed");
        }

        // Consolidated visits and waiters use the same rule even when callers omit the UI flag.
        if (!consolidated && !requireNoDraft)
        {
            await using var role = sql("""
                SELECT m.role='waiter' OR r.role_key='waiter'
                FROM public.tenant_members m
                JOIN public.tenant_roles r ON r.tenant_id=m.tenant_id AND r.id=m.role_id
                WHERE m.tenant_id=@tenant AND m.user_id=@actor AND m.is_active
                """);
            if (await role.ExecuteScalarAsync(ct) is not bool waiter) throw new LiveDiningAccessException();
            if (!waiter)
            {
                // Preserve independent legacy POS drafts, but freeze issued session visits.
                await using var issued = sql("""
                    SELECT EXISTS (SELECT FROM public.restaurant_bills b
                     WHERE b.tenant_id=@tenant AND b.outlet_id=@outlet AND b.session_id=@session AND b.superseded_at IS NULL)
                    """);
                issued.Parameters.AddWithValue("session",sessionId);
                return await issued.ExecuteScalarAsync(ct) is true
                    ? new(409, Error: "This visit already has an invoice.", ConflictCode: "session_billed")
                    : null;
            }
        }

        await using var state = sql("""
            SELECT count(*) FILTER (WHERE status='completed'),
                   count(*) FILTER (WHERE status='draft'),
                   count(*) FILTER (WHERE status='confirmed')
            FROM public.restaurant_orders
            WHERE tenant_id=@tenant AND outlet_id=@outlet AND session_id=@session
            """);
        state.Parameters.AddWithValue("session", sessionId);
        var billed = new OrderResult(409, Error: "Billing has started. Ask the cashier before adding items.",
            ConflictCode: "session_billed");
        await using (var reader = await state.ExecuteReaderAsync(ct))
        {
            await reader.ReadAsync(ct);
            if (reader.GetInt64(0) > 0) return billed;
            if (reader.GetInt64(1) > 0)
                return new(409, Error: "A draft already exists. Refresh and review existing orders before starting another cart.",
                    ConflictCode: "draft_exists");
            if (reader.GetInt64(2) == 0) return null;
        }

        // Check all rounds, including those outside the current UI page. A ticket
        // for just one station is insufficient. Serving is not required here.
        await using var prior = sql("""
            WITH rounds AS (
                SELECT id, status, version FROM public.restaurant_orders
                WHERE tenant_id=@tenant AND outlet_id=@outlet AND session_id=@session
            )
            SELECT EXISTS (
                SELECT 1 FROM public.restaurant_bill_orders b JOIN rounds r ON r.id=b.order_id
                WHERE b.tenant_id=@tenant AND b.outlet_id=@outlet
            ), EXISTS (
                SELECT 1 FROM rounds r WHERE r.status='confirmed' AND (
                    NOT EXISTS (SELECT 1 FROM public.restaurant_order_items i
                        WHERE i.tenant_id=@tenant AND i.outlet_id=@outlet AND i.order_id=r.id)
                    OR EXISTS (
                        SELECT 1 FROM public.restaurant_order_items i
                        WHERE i.tenant_id=@tenant AND i.outlet_id=@outlet AND i.order_id=r.id
                        AND NOT EXISTS (
                            SELECT 1 FROM public.restaurant_kot_lines l
                            JOIN public.restaurant_kot_tickets t ON t.id=l.ticket_id AND t.order_id=l.order_id
                                AND t.tenant_id=l.tenant_id AND t.outlet_id=l.outlet_id
                            WHERE l.tenant_id=@tenant AND l.outlet_id=@outlet AND l.order_id=r.id
                                AND l.order_item_id=i.id AND t.order_version=r.version
                        )
                    )
                )
            )
            """);
        prior.Parameters.AddWithValue("session", sessionId);
        await using var flags = await prior.ExecuteReaderAsync(ct);
        await flags.ReadAsync(ct);
        if (flags.GetBoolean(0)) return billed;
        if (flags.GetBoolean(1))
            return new(409, Error: "Verify kitchen dispatch for the previous order before starting another cart.",
                ConflictCode: "dispatch_pending");
        return null;
    }
}
