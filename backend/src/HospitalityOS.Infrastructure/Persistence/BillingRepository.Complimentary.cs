using System.Data;
using HospitalityOS.Application.Billing;
using HospitalityOS.Domain.Constants;
using Npgsql;
using NpgsqlTypes;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed partial class BillingRepository : IComplimentaryBills
{
    /// <summary>True for a bill given free. Free bills are left out of the discount figures because they have their own.</summary>
    internal const string ComplimentarySql = "(policy_snapshot->'SessionInvoice'->>'Complimentary' IS NOT NULL)";

    public Task<BillingResult<ComplimentaryBill>> MakeComplimentaryAsync(BillingScope scope, Guid sessionId,
        ComplimentaryRequest request, CancellationToken ct)
    {
        if (sessionId == Guid.Empty || !ComplimentaryRules.Valid(request))
            return Task.FromResult(new BillingResult<ComplimentaryBill>(BillingOutcome.Invalid, ErrorCode: "invalid_complimentary"));

        return WithRequestScope<ComplimentaryBill>(scope,
            [Permissions.BillingRead, Permissions.BillingCheckout, Permissions.PaymentsCollect, Permissions.BillingSettle],
            IsolationLevel.ReadCommitted, async tx =>
        {
            var c = tx.Connection!;
            await LiveDiningRepository.LockOutlet(c, tx, scope.TenantId, scope.OutletId, scope.ActorId, ct);
            NpgsqlCommand Sql(string sql, params (string Name, object Value)[] args)
            {
                var cmd = ScopedCommand(tx, scope, sql);
                foreach (var (name, value) in args) cmd.Parameters.AddWithValue(name, value);
                return cmd;
            }
            await using (var ready = Sql("SELECT to_regclass('public.restaurant_complimentary_bills') IS NOT NULL"))
                if (await ready.ExecuteScalarAsync(ct) is not true)
                    return new(BillingOutcome.Conflict, ErrorCode: "complimentary_unavailable");

            // Someone who may cancel orders may approve a free bill, their own included. Anyone else needs one of them.
            Guid approvedBy;
            if (await HoldsAsync(scope.ActorId)) approvedBy = scope.ActorId;
            else if (request.ApprovedBy is not { } approver) return new(BillingOutcome.Forbidden, ErrorCode: "approval_required");
            else if (!await HoldsAsync(approver)) return new(BillingOutcome.Forbidden, ErrorCode: "approval_invalid");
            else approvedBy = approver;

            bool repeated;
            await using (var prior = Sql("SELECT EXISTS(SELECT FROM public.restaurant_bills WHERE tenant_id=@tenant AND outlet_id=@outlet AND operation_id=@op)",
                ("op", request.OperationId)))
                repeated = await prior.ExecuteScalarAsync(ct) is true;

            var requestId = request.RequestId;
            if (request.BillId is { } printed)
            {
                await using (var issued = Sql("SELECT request_id FROM public.restaurant_bills WHERE id=@bill AND session_id=@session AND tenant_id=@tenant AND outlet_id=@outlet",
                    ("bill", printed), ("session", sessionId)))
                    requestId = await issued.ExecuteScalarAsync(ct) as Guid?;
                if (requestId is null) return new(BillingOutcome.NotFound, ErrorCode: "bill_not_found");
                if (!repeated && await ReplacePrintedBillAsync(printed) is { } refused) return new(BillingOutcome.Conflict, ErrorCode: refused);
            }

            var made = await CheckoutInAsync(tx, scope, sessionId, requestId!.Value, request.ExpectedRevision, null, null, null, null, false, null, request, ct);
            if (made.Data is not { BillId: { } billId } bill) return new(made.Outcome, ErrorCode: made.ErrorCode);
            if (made.Outcome == BillingOutcome.Created)
            {
                if (bill.Totals is not { TotalMinor: 0, TaxMinor: 0 }) throw new InvalidOperationException("A free bill must have no charge and no tax.");
                await using (var paid = Sql("UPDATE public.restaurant_bills SET status='paid',version=1 WHERE id=@bill AND tenant_id=@tenant AND outlet_id=@outlet AND status='issued' AND version=0",
                    ("bill", billId)))
                    if (await paid.ExecuteNonQueryAsync(ct) != 1) throw new InvalidOperationException("The free bill was not saved.");
                await using (var evt = Sql("""
                    INSERT INTO public.restaurant_bill_events(bill_id,tenant_id,outlet_id,version,event_type,actor_id,operation_id)
                    VALUES(@bill,@tenant,@outlet,1,'zero_settled',@actor,@op)
                    """, ("bill", billId), ("actor", scope.ActorId), ("op", request.OperationId)))
                    await evt.ExecuteNonQueryAsync(ct);
                await using var why = Sql("""
                    INSERT INTO public.restaurant_complimentary_bills(bill_id,tenant_id,outlet_id,reason_code,note,worth_minor,requested_by,approved_by,replaced_bill_id)
                    VALUES(@bill,@tenant,@outlet,@reason,@note,@worth,@actor,@approved,@replaced)
                    """, ("bill", billId), ("reason", request.ReasonCode), ("worth", bill.Totals.SubtotalMinor),
                    ("actor", scope.ActorId), ("approved", approvedBy));
                why.Parameters.AddWithValue("note", NpgsqlDbType.Text, string.IsNullOrWhiteSpace(request.Note) ? DBNull.Value : request.Note.Trim());
                why.Parameters.AddWithValue("replaced", NpgsqlDbType.Uuid, (object?)request.BillId ?? DBNull.Value);
                await why.ExecuteNonQueryAsync(ct);
            }
            // A refused settle, such as food not served yet, undoes the bill too: nothing above is committed.
            var settled = await SettleInAsync(tx, scope, sessionId, new(billId, 1, request.OperationId), ct);
            return settled.Data is { } settlement
                ? new(BillingOutcome.Success, new(bill, settlement))
                : new(settled.Outcome, ErrorCode: settled.ErrorCode);

            async Task<bool> HoldsAsync(Guid person)
            {
                await tx.SaveAsync("free_bill_permission", ct);
                try
                {
                    await LiveDiningRepository.Authorize(c, tx, scope.TenantId, scope.OutletId, person, Permissions.OrdersCancel, ct);
                    await tx.ReleaseAsync("free_bill_permission", ct);
                    return true;
                }
                catch (HospitalityOS.Application.Abstractions.Tenancy.LiveDiningAccessException)
                {
                    await tx.RollbackAsync("free_bill_permission", ct);
                    return false;
                }
            }

            // Sets an unpaid bill aside and opens its request again, so the free bill covers the same orders. Null when done, else why not.
            async Task<string?> ReplacePrintedBillAsync(Guid bill)
            {
                await using (var visit = Sql("SELECT 1 FROM public.dining_sessions WHERE id=@session AND tenant_id=@tenant AND outlet_id=@outlet AND billing_mode='session' AND closed_at IS NULL FOR UPDATE",
                    ("session", sessionId)))
                    if (await visit.ExecuteScalarAsync(ct) is null) return "session_closed";
                await using (var current = Sql("""
                    SELECT superseded_at IS NOT NULL, split_role IS NOT NULL, status, policy_snapshot->'SessionInvoice'->>'PointsUsed' IS NOT NULL
                    FROM public.restaurant_bills WHERE id=@bill FOR UPDATE
                    """, ("bill", bill)))
                await using (var reader = await current.ExecuteReaderAsync(ct))
                {
                    if (!await reader.ReadAsync(ct) || reader.GetBoolean(0)) return "stale_request";
                    if (reader.GetBoolean(1)) return "free_after_split";
                    if (reader.GetString(2) != "issued") return "free_after_payment";
                    if (reader.GetBoolean(3)) return "free_after_points";
                }
                if (await HasSessionReservationAsync(tx, scope, sessionId, ct)) return "payment_reserved";
                await using (var aside = Sql("UPDATE public.restaurant_bills SET superseded_at=now() WHERE id=@bill", ("bill", bill)))
                    await aside.ExecuteNonQueryAsync(ct);
                await using var reopen = Sql("UPDATE public.session_bill_requests SET status='pending' WHERE id=@request AND status='issued'", ("request", requestId!.Value));
                return await reopen.ExecuteNonQueryAsync(ct) == 1 ? null : "stale_request";
            }
        }, ct);
    }
}
