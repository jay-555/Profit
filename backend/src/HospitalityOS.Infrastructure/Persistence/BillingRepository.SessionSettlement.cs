using System.Data;
using System.Text.Json;
using HospitalityOS.Application.Billing;
using HospitalityOS.Domain.Constants;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed partial class BillingRepository : ISessionSettlementRepository
{
    public Task<BillingResult<SessionSettlement>> SettleAsync(BillingScope scope, Guid sessionId,
        SessionSettlementRequest input, CancellationToken ct)
    {
        if (sessionId == Guid.Empty || input.BillId == Guid.Empty || input.OperationId == Guid.Empty ||
            input.ExpectedBillVersion <= 0)
            return Task.FromResult(new BillingResult<SessionSettlement>(BillingOutcome.Invalid));

        return WithRequestScope<SessionSettlement>(scope,
            [Permissions.BillingRead, Permissions.BillingCheckout, Permissions.PaymentsCollect, Permissions.BillingSettle],
            IsolationLevel.ReadCommitted, async tx =>
        {
            await LiveDiningRepository.LockOutlet(tx.Connection!, tx, scope.TenantId, scope.OutletId, scope.ActorId, ct);
            return await SettleInAsync(tx, scope, sessionId, input, ct);
        }, ct);
    }

    /// <summary>True for a table (not a takeaway or delivery) with food not yet served. Its bill waits to be settled.</summary>
    private const string DineInUnservedSql = """
        (COALESCE(to_jsonb(s)->>'service_mode','dine_in') NOT IN ('takeaway','delivery') AND EXISTS(
          SELECT FROM public.restaurant_kot_tickets k JOIN public.restaurant_orders o ON o.id=k.order_id
          WHERE o.session_id=s.id AND o.status='confirmed' AND k.status<>'served'))
        """;

    private static async Task<BillingResult<SessionSettlement>> SettleInAsync(Npgsql.NpgsqlTransaction tx, BillingScope scope,
        Guid sessionId, SessionSettlementRequest input, CancellationToken ct)
    {
        await using var cmd = ScopedCommand(tx, scope, """
            SELECT settled_at,orders::text FROM public.settle_session(
                @tenant,@outlet,@session,@bill,@expected,@actor,@operation)
            WHERE session_id IS NOT NULL
            """);
        cmd.Parameters.AddWithValue("session", sessionId);
        cmd.Parameters.AddWithValue("bill", input.BillId);
        cmd.Parameters.AddWithValue("expected", input.ExpectedBillVersion);
        cmd.Parameters.AddWithValue("actor", scope.ActorId);
        cmd.Parameters.AddWithValue("operation", input.OperationId);
        DateTimeOffset settledAt;
        CoveredOrder[]? orders;
        var refused = false;
        await using (var reader = await cmd.ExecuteReaderAsync(ct))
        {
            if (!await reader.ReadAsync(ct)) { refused = true; settledAt = default; orders = null; }
            else
            {
                settledAt = reader.GetFieldValue<DateTimeOffset>(0);
                orders = JsonSerializer.Deserialize<CoveredOrder[]>(reader.GetString(1));
            }
        }
        if (refused)
        {
            await using var why = ScopedCommand(tx, scope, $"""
                SELECT {DineInUnservedSql} FROM public.dining_sessions s
                WHERE s.id=@session AND s.tenant_id=@tenant AND s.outlet_id=@outlet
                """);
            why.Parameters.AddWithValue("session", sessionId);
            return new(BillingOutcome.Conflict, ErrorCode: await why.ExecuteScalarAsync(ct) is true ? "unserved" : "settlement_not_verified");
        }
        if (orders is not { Length: > 0 }) return new(BillingOutcome.Unavailable);
        await LoyaltyLedger.EarnAsync(tx, scope, input.BillId, ct);
        await FreeSettledTablesAsync(tx, scope, sessionId, ct);
        return new(BillingOutcome.Success, new(sessionId, input.BillId, input.ExpectedBillVersion,
            input.OperationId, scope.ActorId, settledAt, orders));
    }

    /// <summary>
    /// Closes a dine-in visit and frees its tables once its last bill is settled, whoever took the payment.
    /// A table with a split bill still to pay, or with dishes never sent, stays occupied.
    /// </summary>
    private static async Task FreeSettledTablesAsync(Npgsql.NpgsqlTransaction tx, BillingScope scope, Guid sessionId, CancellationToken ct)
    {
        const string scoped = "tenant_id=@tenant AND outlet_id=@outlet";
        await using (var close = ScopedCommand(tx, scope, $"""
            UPDATE public.dining_sessions s SET closed_at=now(),closed_by=@actor
            WHERE s.id=@session AND s.{scoped.Replace("AND ", "AND s.")} AND s.closed_at IS NULL
              AND COALESCE(to_jsonb(s)->>'service_mode','dine_in') NOT IN ('takeaway','delivery')
              AND NOT EXISTS(SELECT FROM public.restaurant_orders o WHERE o.session_id=s.id AND o.status NOT IN ('cancelled','completed'))
              AND public.session_ready_to_close(s.id)
            """))
        {
            close.Parameters.AddWithValue("session", sessionId);
            close.Parameters.AddWithValue("actor", scope.ActorId);
            if (await close.ExecuteNonQueryAsync(ct) != 1) return;
        }
        await using var free = ScopedCommand(tx, scope, $"""
            WITH released AS (
              UPDATE public.dining_session_table_assignments SET released_at=now(),released_by=@actor
              WHERE session_id=@session AND {scoped} AND released_at IS NULL RETURNING table_id
            )
            UPDATE public.live_dining_tables SET status='available',version=version+1,updated_at=now()
            WHERE {scoped} AND table_id IN (SELECT table_id FROM released)
            """);
        free.Parameters.AddWithValue("session", sessionId);
        free.Parameters.AddWithValue("actor", scope.ActorId);
        await free.ExecuteNonQueryAsync(ct);
    }

    public Task<BillingResult<SessionCashSettlement>> SettleCashAsync(BillingScope scope, Guid sessionId,
        SessionCashSettleRequest input, CancellationToken ct)
    {
        if (sessionId == Guid.Empty || !input.Valid)
            return Task.FromResult(new BillingResult<SessionCashSettlement>(BillingOutcome.Invalid));

        return WithRequestScope<SessionCashSettlement>(scope,
            [Permissions.BillingRead, Permissions.BillingCheckout, Permissions.PaymentsCollect, Permissions.BillingSettle],
            IsolationLevel.ReadCommitted, async tx =>
        {
            var c = tx.Connection!;
            await LiveDiningRepository.LockOutlet(c, tx, scope.TenantId, scope.OutletId, scope.ActorId, ct);
            var version = input.ExpectedBillVersion;
            RecordedPayment? cash = null, due = null;
            if (input.AmountMinor > 0)
            {
                var request = new RecordPaymentRequest(input.BillId, input.PaymentOperationId, version,
                    PaymentMethod.Cash, input.AmountMinor, input.CashTenderedMinor, input.TipMinor);
                var payment = await RecordInAsync(c, tx, scope, request, PaymentHash(scope, request), ct);
                if (payment.Data is not { } recorded)
                    return new(payment.Outcome, ErrorCode: payment.ErrorCode);
                cash = recorded; version = recorded.ResultingBillVersion;
            }
            if (input.DueMinor > 0)
            {
                // The due is owed by the customer on this table; the cashier cannot name someone else.
                await using var who = ScopedCommand(tx, scope, """
                    SELECT customer_id FROM public.dining_session_customers
                    WHERE session_id=@session AND tenant_id=@tenant AND outlet_id=@outlet
                    """);
                who.Parameters.AddWithValue("session", sessionId);
                if (await who.ExecuteScalarAsync(ct) is not Guid customer)
                    return new(BillingOutcome.Conflict, ErrorCode: "customer_required_for_due");
                var request = new RecordPaymentRequest(input.BillId, cash is null ? input.PaymentOperationId : input.DueOperationId!.Value,
                    version, PaymentMethod.Due, input.DueMinor, null);
                var payment = await RecordInAsync(c, tx, scope, request, PaymentHash(scope, request), ct, customer);
                if (payment.Data is not { } recorded)
                    return new(payment.Outcome, ErrorCode: payment.ErrorCode);
                due = recorded;
            }
            var last = (due ?? cash)!;
            // Settle only a bill this cash (and due) clears. Otherwise nothing is kept, so the cashier can correct the amount.
            if (last.RemainingMinor != 0)
                return new(BillingOutcome.Conflict, ErrorCode: "not_fully_paid");
            var settled = await SettleInAsync(tx, scope, sessionId,
                new(input.BillId, last.ResultingBillVersion, input.SettleOperationId), ct);
            if (settled.Data is not { } settlement)
                return new(settled.Outcome, ErrorCode: settled.ErrorCode);
            return cash is null
                ? new(BillingOutcome.Success, new(due!, settlement))
                : new(BillingOutcome.Success, new(cash, settlement, due));
        }, ct);
    }
}
