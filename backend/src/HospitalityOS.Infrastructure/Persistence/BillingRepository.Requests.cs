using System.Data;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Domain.Constants;
using Microsoft.Extensions.Configuration;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed partial class BillingRepository : ISessionBillRequests
{
    private static NpgsqlCommand ScopedCommand(NpgsqlTransaction tx, BillingScope scope, string sql)
    {
        var cmd = new NpgsqlCommand(sql, tx.Connection, tx);
        cmd.Parameters.AddWithValue("tenant", scope.TenantId);
        cmd.Parameters.AddWithValue("outlet", scope.OutletId);
        return cmd;
    }

    private async Task<BillingResult<T>> WithRequestScope<T>(BillingScope scope, string[] permissions,
        IsolationLevel isolation, Func<NpgsqlTransaction, Task<BillingResult<T>>> work, CancellationToken ct) where T : class
    {
        if (permissions.Any(p => !Permissions.All.Contains(p))) return new(BillingOutcome.Forbidden);
        var cs = configuration.GetConnectionString("DefaultConnection");
        if (string.IsNullOrWhiteSpace(cs)) return new(BillingOutcome.Unavailable);
        try
        {
            await using var connection = new NpgsqlConnection(cs);
            await connection.OpenAsync(ct);
            await using var tx = await connection.BeginTransactionAsync(isolation, ct);
            foreach (var permission in permissions)
                await LiveDiningRepository.Authorize(connection, tx, scope.TenantId, scope.OutletId, scope.ActorId, permission, ct);
            var result = await work(tx);
            if (result.Outcome is BillingOutcome.Success or BillingOutcome.Created) await tx.CommitAsync(ct);
            return result;
        }
        catch (LiveDiningAccessException) { return new(BillingOutcome.Forbidden); }
        catch (PostgresException e) when (e.SqlState is "23505" or "40001" or "40P01")
        { return new(BillingOutcome.Conflict, ErrorCode: "concurrent_change"); }
        catch (Exception e) when (e is NpgsqlException or InvalidOperationException or ArgumentException
            or OverflowException or InvalidCastException or System.Text.Json.JsonException) { return new(BillingOutcome.Unavailable); }
    }

    private static readonly string[] WaiterPermissions =
        [Permissions.TablesRead, Permissions.OrdersRead, Permissions.DiningPayableRead, Permissions.DiningBillRequest];
    // The cashier or owner at the ticket asks for the table bill with the rights they already hold.
    private static readonly string[] CashierPermissions =
        [Permissions.TablesRead, Permissions.OrdersRead, Permissions.BillingRead, Permissions.BillingCheckout];

    public Task<BillingResult<BillRequestReceipt>> RequestAsync(BillingScope scope, Guid sessionId,
        RequestSessionBill request, CancellationToken ct) => RequestCoreAsync(scope, sessionId, request, WaiterPermissions, ct);

    public Task<BillingResult<BillRequestReceipt>> CashierRequestAsync(BillingScope scope, Guid sessionId,
        RequestSessionBill request, CancellationToken ct) => RequestCoreAsync(scope, sessionId, request, CashierPermissions, ct);

    public Task<BillingResult<WaiterBillStatus>> CashierStatusAsync(BillingScope scope, Guid sessionId, CancellationToken ct)
        => StatusCoreAsync(scope, sessionId, CashierPermissions, ct);

    /// <summary>The current revision and payable amount of a table, for a cashier who holds the billing rights.</summary>
    public Task<BillingResult<SessionEstimate>> CashierEstimateAsync(BillingScope scope, Guid sessionId, CancellationToken ct)
        => WithRequestScope<SessionEstimate>(scope, CashierPermissions, IsolationLevel.ReadCommitted,
            tx => ReadEstimateAsync(tx.Connection!, tx, scope, sessionId, ct), ct);

    private Task<BillingResult<BillRequestReceipt>> RequestCoreAsync(BillingScope scope, Guid sessionId,
        RequestSessionBill request, string[] permissions, CancellationToken ct)
    {
        if (sessionId == Guid.Empty || !BillRequestPolicy.Valid(request))
            return Task.FromResult(new BillingResult<BillRequestReceipt>(BillingOutcome.Invalid));
        return WithRequestScope<BillRequestReceipt>(scope, permissions,
            IsolationLevel.ReadCommitted, async tx =>
        {
            var c = tx.Connection!;
            await LiveDiningRepository.LockOutlet(c, tx, scope.TenantId, scope.OutletId, scope.ActorId, ct);
            NpgsqlCommand Command(string sql)
            {
                var cmd = ScopedCommand(tx, scope, sql);
                cmd.Parameters.AddWithValue("session", sessionId);
                cmd.Parameters.AddWithValue("actor", scope.ActorId);
                cmd.Parameters.AddWithValue("op", request.OperationId);
                cmd.Parameters.AddWithValue("revision", request.ExpectedRevision);
                return cmd;
            }
            await using (var cmd = Command("""
                SELECT closed_at IS NULL FROM public.dining_sessions
                WHERE id=@session AND tenant_id=@tenant AND outlet_id=@outlet AND billing_mode='session' FOR UPDATE
                """))
            {
                var open = await cmd.ExecuteScalarAsync(ct);
                if (open is null) return new(BillingOutcome.NotFound);
                await using var replay = Command("""
                    SELECT r.id,r.requested_at,x.initial_state,
                           x.actor_id=@actor AND x.session_id=@session AND r.revision=@revision
                    FROM public.session_bill_request_receipts x JOIN public.session_bill_requests r ON r.id=x.request_id
                    WHERE x.tenant_id=@tenant AND x.outlet_id=@outlet AND x.operation_id=@op
                    """);
                await using var reader = await replay.ExecuteReaderAsync(ct);
                if (await reader.ReadAsync(ct))
                    return reader.GetBoolean(3)
                        ? new(BillingOutcome.Success, new(reader.GetGuid(0), sessionId, request.ExpectedRevision,
                            reader.GetFieldValue<DateTimeOffset>(1), reader.GetString(2)))
                        : new(BillingOutcome.Conflict, ErrorCode: "operation_reused");
                if (open is not true) return new(BillingOutcome.Conflict, ErrorCode: "closed");
            }

            await using (var orders = Command("""
                SELECT id FROM public.restaurant_orders WHERE session_id=@session ORDER BY id FOR UPDATE
                """)) await orders.ExecuteNonQueryAsync(ct);
            await using var check = Command("SELECT public.bill_request_blocker(@session)");
            var blocker = await check.ExecuteScalarAsync(ct) as string;
            if (blocker is "unmapped_session" or "draft" or "empty")
                return new(BillingOutcome.Conflict, ErrorCode: blocker);
            if (await LiveDiningRepository.CustomerRequiredAsync(c, tx, scope.TenantId, scope.OutletId, sessionId, ct))
                return new(BillingOutcome.Conflict, ErrorCode: "customer_required");
            var estimate = await ReadEstimateAsync(c, tx, scope, sessionId, ct);
            if (estimate.Data is null) return new(estimate.Outcome, ErrorCode: "estimate_unavailable");
            if (estimate.Data.Revision != request.ExpectedRevision || estimate.Data.ConfirmedPayableMinor is null)
                return new(BillingOutcome.Conflict, ErrorCode: "stale_revision");
            await using (var stale = Command("""
                UPDATE public.session_bill_requests SET status='invalidated'
                WHERE session_id=@session AND status='pending' AND revision<>@revision
                """)) await stale.ExecuteNonQueryAsync(ct);

            var state = BillRequestPolicy.State("pending", true, blocker);
            await using var save = Command("""
                WITH current_request AS (
                  INSERT INTO public.session_bill_requests(tenant_id,outlet_id,session_id,operation_id,requested_by,revision)
                  VALUES(@tenant,@outlet,@session,@op,@actor,@revision)
                  ON CONFLICT(session_id) WHERE status='pending' DO UPDATE SET revision=excluded.revision
                  RETURNING id,requested_at
                ), receipt AS (
                  INSERT INTO public.session_bill_request_receipts(tenant_id,outlet_id,operation_id,actor_id,request_id,session_id,initial_state)
                  SELECT @tenant,@outlet,@op,@actor,id,@session,@state FROM current_request
                )
                SELECT id,requested_at FROM current_request
                """);
            save.Parameters.AddWithValue("state", state);
            Guid requestId;
            DateTimeOffset requestedAt;
            await using (var saved = await save.ExecuteReaderAsync(ct))
            {
                await saved.ReadAsync(ct);
                requestId = saved.GetGuid(0);
                requestedAt = saved.GetFieldValue<DateTimeOffset>(1);
            }
            // The person at the till is already making this bill, so nobody else needs a "Bill requested" alert for it.
            if (ReferenceEquals(permissions, CashierPermissions)) await ResolveBillAlertAsync(tx, requestId, ct);
            return new(BillingOutcome.Success, new(requestId, sessionId, request.ExpectedRevision, requestedAt, state));
        }, ct);
    }

    private static async Task ResolveBillAlertAsync(NpgsqlTransaction tx, Guid requestId, CancellationToken ct)
    {
        // An alert must never stop a bill, and a restaurant without the alerts update has none to clear.
        await tx.SaveAsync("bill_alert", ct);
        try
        {
            await using var cmd = new NpgsqlCommand("SELECT hospitality_private.resolve_notifications(@request,'bill.requested')", tx.Connection, tx);
            cmd.Parameters.AddWithValue("request", requestId);
            await cmd.ExecuteNonQueryAsync(ct);
            await tx.ReleaseAsync("bill_alert", ct);
        }
        catch (PostgresException) { await tx.RollbackAsync("bill_alert", ct); }
    }

    public Task<BillingResult<WaiterBillStatus>> StatusAsync(BillingScope scope, Guid sessionId, CancellationToken ct)
        => StatusCoreAsync(scope, sessionId, WaiterPermissions, ct);

    private Task<BillingResult<WaiterBillStatus>> StatusCoreAsync(BillingScope scope, Guid sessionId, string[] permissions, CancellationToken ct)
        => WithRequestScope<WaiterBillStatus>(scope, permissions,
            IsolationLevel.RepeatableRead, async tx =>
        {
            await using var cmd = ScopedCommand(tx, scope, $"""
                SELECT CASE WHEN EXISTS(SELECT FROM public.restaurant_bills b WHERE b.session_id=s.id AND b.superseded_at IS NULL)
                          AND NOT EXISTS(SELECT FROM public.restaurant_bills b WHERE b.session_id=s.id AND b.superseded_at IS NULL
                            AND NOT EXISTS(SELECT FROM public.session_settlements x WHERE x.bill_id=b.id)) THEN 'settled'
                    WHEN EXISTS(SELECT FROM public.restaurant_bills b WHERE b.session_id=s.id AND b.superseded_at IS NULL) THEN 'issued'
                    WHEN r.status='issued' THEN 'issued'
                    WHEN r.status='invalidated' THEN 'stale'
                    WHEN r.status IS NULL THEN 'none'
                    WHEN public.bill_request_blocker(s.id) IS NULL THEN 'ready' ELSE 'waiting' END, r.revision,
                    (SELECT b.id FROM public.restaurant_bills b WHERE b.session_id=s.id AND b.tenant_id=s.tenant_id AND b.outlet_id=s.outlet_id
                       AND b.superseded_at IS NULL
                       AND NOT EXISTS(SELECT FROM public.session_settlements x WHERE x.bill_id=b.id)
                     ORDER BY b.split_index NULLS FIRST, b.issued_at LIMIT 1),
                    {DineInUnservedSql},
                    to_regclass('public.restaurant_complimentary_bills') IS NOT NULL
                FROM public.dining_sessions s LEFT JOIN LATERAL (
                    SELECT status,revision FROM public.session_bill_requests
                    WHERE session_id=s.id ORDER BY (status='issued') DESC,(status='pending') DESC,requested_at DESC LIMIT 1
                ) r ON true
                WHERE s.id=@session AND s.tenant_id=@tenant AND s.outlet_id=@outlet
                  AND s.billing_mode='session'
                  -- The payment that settles a table also closes its visit. A screen still open on it is told it is paid, not that it is gone.
                  AND (s.closed_at IS NULL OR EXISTS(SELECT FROM public.session_settlements x JOIN public.restaurant_bills b ON b.id=x.bill_id WHERE b.session_id=s.id))
                """);
            cmd.Parameters.AddWithValue("session", sessionId);
            string status; string? revision; Guid? billId; bool serveFirst, freeBills;
            await using (var reader = await cmd.ExecuteReaderAsync(ct))
            {
                if (!await reader.ReadAsync(ct)) return new(BillingOutcome.NotFound);
                status = reader.GetString(0);
                revision = reader.IsDBNull(1) ? null : reader.GetString(1);
                billId = reader.IsDBNull(2) ? null : reader.GetGuid(2);
                serveFirst = reader.GetBoolean(3);
                freeBills = reader.GetBoolean(4);
            }
            var splitBills = new List<SplitBillStatus>();
            string? splitKind = null;
            var canUndo = false;
            await using (var split = ScopedCommand(tx, scope, """
                SELECT b.id, b.bill_number, COALESCE(b.split_index,1), b.total_minor, b.status, b.split_kind,
                       EXISTS(SELECT FROM public.session_settlements x WHERE x.bill_id=b.id),
                       NOT EXISTS(SELECT FROM public.restaurant_bill_payments p
                                  JOIN public.restaurant_bills c ON c.id=p.bill_id
                                  WHERE c.session_id=@session AND c.split_role='child' AND c.superseded_at IS NULL)
                FROM public.restaurant_bills b
                WHERE b.session_id=@session AND b.tenant_id=@tenant AND b.outlet_id=@outlet
                  AND b.split_role='child' AND b.superseded_at IS NULL
                ORDER BY b.split_index, b.issued_at
                """))
            {
                split.Parameters.AddWithValue("session", sessionId);
                await using var rows = await split.ExecuteReaderAsync(ct);
                while (await rows.ReadAsync(ct))
                {
                    splitKind = rows.IsDBNull(5) ? splitKind : rows.GetString(5);
                    canUndo = rows.GetBoolean(7);
                    splitBills.Add(new(rows.GetGuid(0), rows.GetString(1), rows.GetInt32(2), rows.GetInt64(3), rows.GetString(4), rows.GetBoolean(6)));
                }
            }
            return new(BillingOutcome.Success, new(sessionId, status, revision, billId,
                splitBills.Count > 0 ? splitBills : null, canUndo && splitBills.Count > 0, splitKind, serveFirst, freeBills));
        }, ct);

    public Task<BillingResult<BillQueuePage>> QueueAsync(BillingScope scope, int offset, int limit, CancellationToken ct)
        => ReadQueueAsync(scope, offset, limit, null, ct);

    public Task<BillingResult<BillQueuePage>> QueueForSessionAsync(BillingScope scope, Guid sessionId, CancellationToken ct)
        => ReadQueueAsync(scope, 0, 20, sessionId, ct);

    private Task<BillingResult<BillQueuePage>> ReadQueueAsync(BillingScope scope, int offset, int limit, Guid? sessionId, CancellationToken ct)
    {
        if (offset < 0 || limit is < 1 or > 50 || sessionId == Guid.Empty)
            return Task.FromResult(new BillingResult<BillQueuePage>(BillingOutcome.Invalid));
        return WithRequestScope<BillQueuePage>(scope, [Permissions.BillingRead, Permissions.BillingCheckout],
            IsolationLevel.RepeatableRead, async tx =>
        {
            var rows = new List<BillQueueItem>();
            await using var cmd = ScopedCommand(tx, scope, """
                SELECT r.id,r.session_id,r.revision,r.requested_at,r.status,
                  ARRAY(SELECT table_id FROM public.dining_session_table_assignments
                        WHERE session_id=r.session_id AND released_at IS NULL ORDER BY table_id),
                  public.bill_request_blocker(r.session_id),
                  ARRAY(SELECT t.label FROM public.dining_session_table_assignments a
                        JOIN public.dining_tables t ON t.id=a.table_id
                        WHERE a.session_id=r.session_id AND a.released_at IS NULL ORDER BY a.table_id),
                  (SELECT id FROM public.restaurant_bills WHERE request_id=r.id AND session_id=r.session_id AND superseded_at IS NULL ORDER BY split_index NULLS FIRST, issued_at LIMIT 1),
                  EXISTS(SELECT FROM public.restaurant_bills b WHERE b.session_id=r.session_id AND b.superseded_at IS NULL)
                    AND NOT EXISTS(SELECT FROM public.restaurant_bills b WHERE b.session_id=r.session_id AND b.superseded_at IS NULL
                      AND NOT EXISTS(SELECT FROM public.session_settlements x WHERE x.bill_id=b.id))
                FROM public.session_bill_requests r JOIN public.dining_sessions s ON s.id=r.session_id
                WHERE r.tenant_id=@tenant AND r.outlet_id=@outlet AND s.closed_at IS NULL
                  AND (@session IS NULL OR (r.session_id=@session AND r.status<>'invalidated'))
                ORDER BY (r.status='pending') DESC,r.requested_at,r.id LIMIT @limit OFFSET @offset
                """);
            cmd.Parameters.AddWithValue("limit", limit);
            cmd.Parameters.AddWithValue("offset", offset);
            cmd.Parameters.AddWithValue("session", NpgsqlTypes.NpgsqlDbType.Uuid, (object?)sessionId ?? DBNull.Value);
            await using (var reader = await cmd.ExecuteReaderAsync(ct))
                while (await reader.ReadAsync(ct))
                    rows.Add(new(new(reader.GetGuid(0), reader.GetGuid(1), reader.GetString(2),
                        reader.GetFieldValue<DateTimeOffset>(3), reader.GetString(4)),
                        reader.GetFieldValue<Guid[]>(5), reader.IsDBNull(6) ? null : reader.GetString(6),
                        reader.GetFieldValue<string[]>(7), reader.IsDBNull(8) ? null : reader.GetGuid(8), reader.GetBoolean(9)));

            for (var i = 0; i < rows.Count; i++)
            {
                var row = rows[i];
                var current = false;
                if (row.Request.Status == "pending")
                {
                    var estimate = await ReadEstimateAsync(tx.Connection!, tx, scope, row.Request.SessionId, ct);
                    if (estimate.Outcome == BillingOutcome.Unavailable) return new(BillingOutcome.Unavailable);
                    current = estimate.Data?.Revision == row.Request.Revision;
                }
                var state = BillRequestPolicy.State(row.Request.Status, current, row.Blocker);
                rows[i] = row with { Request = row.Request with { Status = state },
                    Blocker = state switch { "waiting" => row.Blocker, "stale" => "revision_changed", _ => null } };
            }
            return new(BillingOutcome.Success, new(rows, offset, limit));
        }, ct);
    }
}
