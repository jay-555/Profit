using System.Data;
using System.Security.Cryptography;
using System.Text.Json;
using HospitalityOS.Application.Billing;
using HospitalityOS.Domain.Constants;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

/// <summary>
/// Dues: the part of a settled bill a customer still owes (a payment row with method 'due'), and the cash collected
/// against it later. Works only after the tips and dues SQL update; before it, both calls answer unavailable.
/// </summary>
public sealed partial class BillingRepository : IDuesRepository
{
    private const string DueSelect = """
        SELECT p.id, p.bill_id, b.bill_number, p.due_customer_id, c.display_name, c.phone, p.amount_minor,
               COALESCE((SELECT sum(d.amount_minor) FROM public.restaurant_due_collections d
                         WHERE d.due_payment_id=p.id AND d.tenant_id=p.tenant_id AND d.outlet_id=p.outlet_id),0)::bigint,
               p.recorded_at
        FROM public.restaurant_bill_payments p
        JOIN public.restaurant_bills b ON b.id=p.bill_id AND b.tenant_id=p.tenant_id AND b.outlet_id=p.outlet_id
        JOIN public.restaurant_customers c ON c.id=p.due_customer_id AND c.tenant_id=p.tenant_id
        WHERE p.tenant_id=@tenant AND p.outlet_id=@outlet AND p.method='due'
        """;

    private static DueEntry ReadDue(NpgsqlDataReader rd)
    {
        var due = rd.GetInt64(6); var collected = rd.GetInt64(7);
        if (collected < 0 || collected > due) throw new InvalidOperationException("Due ledger out of range");
        return new(rd.GetGuid(0), rd.GetGuid(1), rd.IsDBNull(2) ? null : rd.GetString(2), rd.GetGuid(3),
            rd.IsDBNull(4) ? null : rd.GetString(4), rd.IsDBNull(5) ? null : rd.GetString(5),
            due, collected, due - collected, rd.GetFieldValue<DateTimeOffset>(8));
    }

    public Task<BillingResult<DueList>> ListAsync(BillingScope scope, bool includeCleared, CancellationToken ct)
        => WithRequestScope<DueList>(scope, [Permissions.BillingRead], IsolationLevel.RepeatableRead, async tx =>
        {
            var dues = new List<DueEntry>();
            await using (var cmd = ScopedCommand(tx, scope, DueSelect + " ORDER BY p.recorded_at DESC, p.id LIMIT 1000"))
            await using (var rd = await cmd.ExecuteReaderAsync(ct))
                while (await rd.ReadAsync(ct))
                {
                    var due = ReadDue(rd);
                    if (includeCleared || due.OutstandingMinor > 0) dues.Add(due);
                }
            return new(BillingOutcome.Success, new DueList(dues, dues.Sum(d => d.OutstandingMinor)));
        }, ct);

    public Task<BillingResult<DueCollection>> CollectAsync(BillingScope scope, Guid paymentId, DueCollectRequest request, CancellationToken ct)
    {
        if (paymentId == Guid.Empty || !request.Valid)
            return Task.FromResult(new BillingResult<DueCollection>(BillingOutcome.Invalid));
        var hash = Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new { scope, paymentId, request }))).ToLowerInvariant();
        return WithRequestScope<DueCollection>(scope, [Permissions.BillingRead, Permissions.PaymentsCollect], IsolationLevel.ReadCommitted, async tx =>
        {
            var c = tx.Connection!;
            await LiveDiningRepository.LockOutlet(c, tx, scope.TenantId, scope.OutletId, scope.ActorId, ct);
            NpgsqlCommand Sql(string sql)
            {
                var cmd = ScopedCommand(tx, scope, sql);
                cmd.Parameters.AddWithValue("payment", paymentId);
                cmd.Parameters.AddWithValue("op", request.OperationId);
                cmd.Parameters.AddWithValue("actor", scope.ActorId);
                return cmd;
            }
            const string columns = "id,due_payment_id,operation_id,amount_minor,cash_tendered_minor,cash_change_minor,collected_by,collected_at";
            // The due row is locked first, so two cashiers collecting the same due are served one after the other.
            long amount;
            await using (var cmd = Sql("SELECT amount_minor FROM public.restaurant_bill_payments WHERE id=@payment AND tenant_id=@tenant AND outlet_id=@outlet AND method='due' FOR UPDATE"))
            {
                if (await cmd.ExecuteScalarAsync(ct) is not long value) return new(BillingOutcome.NotFound, ErrorCode: "due_not_found");
                amount = value;
            }
            long collected;
            await using (var cmd = Sql("SELECT COALESCE(sum(amount_minor),0)::bigint FROM public.restaurant_due_collections WHERE due_payment_id=@payment AND tenant_id=@tenant AND outlet_id=@outlet"))
                collected = (long)(await cmd.ExecuteScalarAsync(ct))!;
            // A retry of the same collection answers with what was recorded.
            await using (var cmd = Sql("SELECT " + columns + ",request_hash FROM public.restaurant_due_collections WHERE tenant_id=@tenant AND outlet_id=@outlet AND operation_id=@op"))
            await using (var rd = await cmd.ExecuteReaderAsync(ct))
                if (await rd.ReadAsync(ct))
                {
                    if (rd.GetGuid(1) != paymentId || rd.GetGuid(6) != scope.ActorId || rd.GetString(8) != hash)
                        return new(BillingOutcome.Conflict, ErrorCode: "operation_conflict");
                    return new(BillingOutcome.Success, new(rd.GetGuid(0), paymentId, request.OperationId, rd.GetInt64(3), rd.GetInt64(4),
                        rd.GetInt64(5), amount - collected, scope.ActorId, rd.GetFieldValue<DateTimeOffset>(7)));
                }
            await using var support=Sql("SELECT to_regclass('public.restaurant_payment_attempts') IS NOT NULL");
            if(await support.ExecuteScalarAsync(ct) is true && !(await PolicyAsync(tx,scope,ct)).Cash)
                return new(BillingOutcome.Conflict,ErrorCode:"outlet_cash_disabled");
            if (collected < 0 || collected > amount) return new(BillingOutcome.Unavailable, ErrorCode: "due_ledger_invalid");
            if (request.AmountMinor > amount - collected) return new(BillingOutcome.Conflict, ErrorCode: "more_than_due");
            await using (var cmd = Sql("INSERT INTO public.restaurant_due_collections(due_payment_id,tenant_id,outlet_id,operation_id,request_hash,method,amount_minor,cash_tendered_minor,cash_change_minor,collected_by) VALUES(@payment,@tenant,@outlet,@op,@hash,'cash',@amount,@tender,@change,@actor) RETURNING " + columns))
            {
                cmd.Parameters.AddWithValue("hash", hash);
                cmd.Parameters.AddWithValue("amount", request.AmountMinor);
                cmd.Parameters.AddWithValue("tender", request.CashTenderedMinor);
                cmd.Parameters.AddWithValue("change", request.CashTenderedMinor - request.AmountMinor);
                await using var rd = await cmd.ExecuteReaderAsync(ct);
                if (!await rd.ReadAsync(ct)) throw new InvalidOperationException("Due collection insert missing");
                return new(BillingOutcome.Created, new(rd.GetGuid(0), paymentId, request.OperationId, rd.GetInt64(3), rd.GetInt64(4),
                    rd.GetInt64(5), amount - collected - request.AmountMinor, scope.ActorId, rd.GetFieldValue<DateTimeOffset>(7)));
            }
        }, ct);
    }
}
