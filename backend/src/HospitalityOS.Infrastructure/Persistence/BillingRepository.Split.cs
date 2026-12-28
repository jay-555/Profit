using System.Data;
using System.Security.Cryptography;
using System.Text.Json;
using HospitalityOS.Application.Billing;
using HospitalityOS.Domain.Constants;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed partial class BillingRepository
{
    // Caller holds the same outlet lock as payment creation. A pending attempt
    // can still be captured even if the customer has closed Checkout.
    private static async Task<bool> HasSessionReservationAsync(NpgsqlTransaction tx, BillingScope scope, Guid session, CancellationToken ct)
    {
        await using var check = ScopedCommand(tx, scope, "SELECT to_regclass('public.restaurant_payment_attempts') IS NOT NULL");
        if (await check.ExecuteScalarAsync(ct) is not true) return false;

        await using var pending = ScopedCommand(tx, scope, """
            SELECT EXISTS (
              SELECT FROM public.restaurant_bills b
              JOIN public.restaurant_payment_attempts a ON a.bill_id=b.id AND a.tenant_id=b.tenant_id AND a.outlet_id=b.outlet_id
              WHERE b.tenant_id=@tenant AND b.outlet_id=@outlet AND b.session_id=@session
                AND b.superseded_at IS NULL AND a.status IN ('pending','creating','review'))
            """);
        pending.Parameters.AddWithValue("session", session);
        return await pending.ExecuteScalarAsync(ct) is true;
    }

    public async Task<BillingResult<SessionSplitResult>> SplitSessionAsync(BillingScope scope, Guid session,
        SessionSplitRequest request, CancellationToken ct)
    {
        if (session == Guid.Empty || request.OperationId == Guid.Empty
            || request.Kind is not ("equal" or "item")
            || request.Count is < SplitBillCalculator.MinParts or > SplitBillCalculator.MaxParts)
            return new(BillingOutcome.Invalid, ErrorCode: "invalid_split");
        if (request.Kind == "item" && (request.Assignments is null || request.Assignments.Count == 0))
            return new(BillingOutcome.Invalid, ErrorCode: "invalid_split");

        if (request.BillId is null)
        {
            if (request.RequestId is not Guid pendingRequest || request.ExpectedRevision is not { Length: 64 } revision)
                return new(BillingOutcome.Invalid, ErrorCode: "invalid_split");
            var preview = await PreviewSessionAsync(scope, session, new(pendingRequest, revision, request.Discount, request.CouponCode, request.CustomerTagId, RedeemPoints: request.RedeemPoints), ct);
            if (preview.Data is null) return new(preview.Outcome, ErrorCode: preview.ErrorCode ?? "estimate_unavailable");
            var issued = await IssueSessionAsync(scope, session,
                new(pendingRequest, Guid.NewGuid(), preview.Data.PreviewFingerprint, request.Discount, request.CouponCode, request.CustomerTagId, RedeemPoints: request.RedeemPoints), ct);
            if (issued.Data?.BillId is not Guid issuedId)
                return new(issued.Outcome, ErrorCode: issued.ErrorCode ?? "issue_failed");
            request = request with { BillId = issuedId };
        }

        return await WithRequestScope<SessionSplitResult>(scope, [Permissions.BillingRead, Permissions.BillingCheckout],
            IsolationLevel.ReadCommitted, async tx =>
        {
            var c = tx.Connection!;
            await LiveDiningRepository.LockOutlet(c, tx, scope.TenantId, scope.OutletId, scope.ActorId, ct);
            NpgsqlCommand Sql(string sql, params (string Name, object? Value)[] args)
            {
                var cmd = ScopedCommand(tx, scope, sql);
                cmd.Parameters.AddWithValue("session", session);
                foreach (var a in args) cmd.Parameters.AddWithValue(a.Name, a.Value ?? DBNull.Value);
                return cmd;
            }

            await using (var replay = Sql("SELECT id FROM public.session_bill_splits WHERE tenant_id=@tenant AND outlet_id=@outlet AND operation_id=@op",
                ("op", request.OperationId)))
            {
                if (await replay.ExecuteScalarAsync(ct) is Guid prior)
                    return await ReadSplitAsync(Sql, session, prior, ct);
            }

            await using (var visit = Sql("""
                SELECT closed_at IS NULL FROM public.dining_sessions
                WHERE id=@session AND tenant_id=@tenant AND outlet_id=@outlet AND billing_mode='session' FOR UPDATE
                """))
            {
                var active = await visit.ExecuteScalarAsync(ct);
                if (active is null) return new(BillingOutcome.NotFound);
                if (active is not true) return new(BillingOutcome.Conflict, ErrorCode: "session_closed");
            }

            await using (var existing = Sql("""
                SELECT count(*) FROM public.restaurant_bills
                WHERE session_id=@session AND tenant_id=@tenant AND outlet_id=@outlet
                  AND split_role='child' AND superseded_at IS NULL
                """))
            {
                if (Convert.ToInt64(await existing.ExecuteScalarAsync(ct)) > 0)
                    return new(BillingOutcome.Conflict, ErrorCode: "already_split");
            }

            SessionInvoice? source = null;
            Guid? parentId = request.BillId;
            Guid requestId;
            await using (var issued = Sql("""
                SELECT policy_snapshot->>'SessionInvoice', status, request_id
                FROM public.restaurant_bills
                WHERE id=@bill AND session_id=@session AND tenant_id=@tenant AND outlet_id=@outlet
                  AND superseded_at IS NULL FOR UPDATE
                """, ("bill", request.BillId!.Value)))
            await using (var reader = await issued.ExecuteReaderAsync(ct))
            {
                if (!await reader.ReadAsync(ct) || reader.IsDBNull(0))
                    return new(BillingOutcome.NotFound, ErrorCode: "bill_not_found");
                if (reader.GetString(1) != "issued")
                    return new(BillingOutcome.Conflict, ErrorCode: "split_after_payment");
                source = JsonSerializer.Deserialize<SessionInvoice>(reader.GetString(0));
                requestId = reader.GetGuid(2);
            }
            if (source is null || source.Lines.Count == 0)
                return new(BillingOutcome.Unavailable, ErrorCode: "snapshot_unavailable");

            if (await HasSessionReservationAsync(tx, scope, session, ct))
                return new(BillingOutcome.Conflict, ErrorCode: "payment_reserved");

            IReadOnlyList<SplitPortion> portions;
            try
            {
                portions = request.Kind == "equal"
                    ? SplitBillCalculator.EqualPortions(source.Lines, source.Totals, request.Count)
                    : SplitBillCalculator.ByItem(source.Lines, source.Totals, request.Count, request.Assignments!);
            }
            catch (Exception e) when (e is ArgumentException or InvalidOperationException)
            {
                return new(BillingOutcome.Invalid, ErrorCode: "invalid_split");
            }

            var taxRules = await OutletTaxRules.LoadAsync(c, tx, configuration, scope.TenantId, scope.OutletId, ct);
            if (await ReadSellerAsync(c, tx, scope, taxRules, ct) is not { } seller) return new(BillingOutcome.Unavailable);
            var receipt = await CaptureReceiptLayoutAsync(c, tx, scope.TenantId, scope.OutletId, seller, ct);
            var group = Guid.NewGuid();
            var splitId = Guid.NewGuid();

            if (parentId is Guid parent)
            {
                await using var mark = Sql("""
                    UPDATE public.restaurant_bills
                    SET superseded_at=now(), split_group_id=@group, split_role='parent', split_kind=@kind, split_count=@count
                    WHERE id=@bill AND superseded_at IS NULL AND status='issued'
                    """, ("bill", parent), ("group", group), ("kind", request.Kind), ("count", request.Count));
                if (await mark.ExecuteNonQueryAsync(ct) != 1)
                    return new(BillingOutcome.Conflict, ErrorCode: "split_after_payment");
                // Split audit lives in session_bill_splits so payment versions stay sequential.
            }

            var bills = new List<SessionSplitBill>();
            var usedPoints = source.PointsUsed is long used ? LoyaltyPoints.Share(used, portions.Select(p => p.Totals.DiscountMinor).ToArray()) : null;
            foreach (var portion in portions)
            {
                var number = await AllocateNumberAsync(c, tx, scope.TenantId, scope.OutletId, receipt.Series, ct);
                var id = Guid.NewGuid();
                var op = Guid.NewGuid();
                var coverage = portion.Lines.Select(l => l.OrderId).Distinct()
                    .Select(orderId => source.Coverage.First(x => x.OrderId == orderId)).ToArray();
                if (coverage.Length == 0) coverage = source.Coverage.ToArray();
                var issued = source with
                {
                    Coverage = coverage,
                    Lines = portion.Lines,
                    Totals = portion.Totals,
                    PointsUsed = usedPoints?[bills.Count],
                    BillId = id,
                    BillNumber = number,
                    IssuedBy = scope.ActorId,
                    IssuedAt = DateTimeOffset.UtcNow,
                    PreviewFingerprint = source.PreviewFingerprint
                };
                var hash = Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new { scope, session, request.OperationId, portion.Index }))).ToLowerInvariant();
                await using (var header = Sql("""
                    INSERT INTO public.restaurant_bills(id,tenant_id,outlet_id,session_id,request_id,currency,
                      bill_number,operation_id,request_hash,calculation_version,policy_snapshot,receipt_snapshot,
                      subtotal_minor,discount_minor,service_minor,taxable_minor,tax_minor,rounding_minor,total_minor,issued_by,issued_at,
                      split_group_id,split_role,split_kind,split_index,split_count,split_of_bill_id)
                    VALUES(@id,@tenant,@outlet,@session,@request,'INR',@number,@op,@hash,@calc,CAST(@policy AS jsonb),
                      CAST(@receipt AS jsonb),@subtotal,@discount,@service,@taxable,@tax,@rounding,@total,@actor,@at,
                      @group,'child',@kind,@index,@count,@parent)
                    """, ("id", id), ("request", requestId), ("number", number), ("op", op), ("hash", hash),
                    ("calc", issued.CalculationVersion), ("policy", JsonSerializer.Serialize(new { SessionInvoice = issued })),
                    ("receipt", JsonSerializer.Serialize(receipt)), ("subtotal", portion.Totals.SubtotalMinor),
                    ("discount", portion.Totals.DiscountMinor), ("service", portion.Totals.ServiceMinor),
                    ("taxable", portion.Totals.TaxableMinor), ("tax", portion.Totals.TaxMinor),
                    ("rounding", portion.Totals.RoundingMinor), ("total", portion.Totals.TotalMinor),
                    ("actor", scope.ActorId), ("at", issued.IssuedAt!.Value), ("group", group),
                    ("kind", request.Kind), ("index", portion.Index), ("count", request.Count),
                    ("parent", (object?)parentId ?? DBNull.Value)))
                    await header.ExecuteNonQueryAsync(ct);
                await WriteInvoiceLinesAsync(tx, scope, id, op, portion.Lines, ct);
                bills.Add(new(id, number, portion.Index, portion.Totals.TotalMinor, "issued"));
            }

            await using (var save = Sql("""
                INSERT INTO public.session_bill_splits(id,tenant_id,outlet_id,session_id,kind,bill_count,parent_bill_id,operation_id,actor_id)
                VALUES(@id,@tenant,@outlet,@session,@kind,@count,@parent,@op,@actor)
                """, ("id", splitId), ("kind", request.Kind), ("count", request.Count),
                ("parent", (object?)parentId ?? DBNull.Value), ("op", request.OperationId), ("actor", scope.ActorId)))
                await save.ExecuteNonQueryAsync(ct);

            return new(BillingOutcome.Created, new(session, splitId, request.Kind, request.Count, bills, true));
        }, ct);
    }

    public Task<BillingResult<SessionSplitResult>> UndoSplitAsync(BillingScope scope, Guid session,
        SessionSplitUndoRequest request, CancellationToken ct)
    {
        if (session == Guid.Empty || request.OperationId == Guid.Empty)
            return Task.FromResult(new BillingResult<SessionSplitResult>(BillingOutcome.Invalid));
        return WithRequestScope<SessionSplitResult>(scope, [Permissions.BillingRead, Permissions.BillingCheckout],
            IsolationLevel.ReadCommitted, async tx =>
        {
            var c = tx.Connection!;
            // The split keeps who made it, not who undid it, so the activity log needs the name.
            await tx.NameActorAsync(ct);
            await LiveDiningRepository.LockOutlet(c, tx, scope.TenantId, scope.OutletId, scope.ActorId, ct);
            NpgsqlCommand Sql(string sql, params (string Name, object? Value)[] args)
            {
                var cmd = ScopedCommand(tx, scope, sql);
                cmd.Parameters.AddWithValue("session", session);
                foreach (var a in args) cmd.Parameters.AddWithValue(a.Name, a.Value ?? DBNull.Value);
                return cmd;
            }

            await using (var visit = Sql("""
                SELECT 1 FROM public.dining_sessions
                WHERE id=@session AND tenant_id=@tenant AND outlet_id=@outlet AND billing_mode='session' AND closed_at IS NULL FOR UPDATE
                """))
            {
                if (await visit.ExecuteScalarAsync(ct) is null) return new(BillingOutcome.NotFound);
            }

            Guid splitId; Guid? parentId; string kind; int count;
            await using (var split = Sql("""
                SELECT id, parent_bill_id, kind, bill_count FROM public.session_bill_splits
                WHERE session_id=@session AND tenant_id=@tenant AND outlet_id=@outlet AND undone_at IS NULL
                ORDER BY created_at DESC LIMIT 1 FOR UPDATE
                """))
            await using (var reader = await split.ExecuteReaderAsync(ct))
            {
                if (!await reader.ReadAsync(ct)) return new(BillingOutcome.Conflict, ErrorCode: "split_not_found");
                splitId = reader.GetGuid(0);
                parentId = reader.IsDBNull(1) ? null : reader.GetGuid(1);
                kind = reader.GetString(2);
                count = reader.GetInt32(3);
            }

            if (await HasSessionReservationAsync(tx, scope, session, ct))
                return new(BillingOutcome.Conflict, ErrorCode: "payment_reserved");

            await using (var paid = Sql("""
                SELECT EXISTS(
                  SELECT FROM public.restaurant_bills b
                  JOIN public.restaurant_bill_payments p ON p.bill_id=b.id
                  WHERE b.session_id=@session AND b.split_role='child' AND b.superseded_at IS NULL)
                """))
            {
                if (await paid.ExecuteScalarAsync(ct) is true)
                    return new(BillingOutcome.Conflict, ErrorCode: "split_already_paid");
            }

            await using (var hide = Sql("""
                UPDATE public.restaurant_bills SET superseded_at=now()
                WHERE session_id=@session AND split_role='child' AND superseded_at IS NULL
                """))
                await hide.ExecuteNonQueryAsync(ct);

            if (parentId is Guid parent)
            {
                await using var restore = Sql("""
                    UPDATE public.restaurant_bills
                    SET superseded_at=NULL, split_role=NULL, split_kind=NULL, split_count=NULL, split_group_id=NULL
                    WHERE id=@bill
                    """, ("bill", parent));
                await restore.ExecuteNonQueryAsync(ct);
                // Undo is recorded by session_bill_splits.undone_at.
            }

            await using (var done = Sql("UPDATE public.session_bill_splits SET undone_at=now() WHERE id=@id", ("id", splitId)))
                await done.ExecuteNonQueryAsync(ct);

            return new(BillingOutcome.Success, new(session, splitId, kind, count, [], false));
        }, ct);
    }

    private static async Task<BillingResult<SessionSplitResult>> ReadSplitAsync(
        Func<string, (string Name, object? Value)[], NpgsqlCommand> sql, Guid session, Guid splitId, CancellationToken ct)
    {
        string kind; int count;
        await using (var cmd = sql("SELECT kind, bill_count FROM public.session_bill_splits WHERE id=@id", [("id", splitId)]))
        await using (var reader = await cmd.ExecuteReaderAsync(ct))
        {
            if (!await reader.ReadAsync(ct)) return new(BillingOutcome.Unavailable);
            kind = reader.GetString(0); count = reader.GetInt32(1);
        }
        var bills = new List<SessionSplitBill>();
        await using (var cmd = sql("""
            SELECT id, bill_number, split_index, total_minor, status FROM public.restaurant_bills
            WHERE session_id=@session AND split_role='child' AND superseded_at IS NULL
            ORDER BY split_index
            """, []))
        await using (var reader = await cmd.ExecuteReaderAsync(ct))
            while (await reader.ReadAsync(ct))
                bills.Add(new(reader.GetGuid(0), reader.GetString(1), reader.GetInt32(2), reader.GetInt64(3), reader.GetString(4)));
        return new(BillingOutcome.Success, new(session, splitId, kind, count, bills, bills.Count > 0));
    }

    private static async Task WriteSplitEventAsync(Func<string, (string Name, object? Value)[], NpgsqlCommand> sql,
        Guid billId, Guid actor, Guid operationId, string eventType, CancellationToken ct)
    {
        await using var version = sql("SELECT COALESCE(max(version),0)+1 FROM public.restaurant_bill_events WHERE bill_id=@bill", [("bill", billId)]);
        var next = Convert.ToInt64(await version.ExecuteScalarAsync(ct));
        await using var cmd = sql("""
            INSERT INTO public.restaurant_bill_events(bill_id,tenant_id,outlet_id,version,event_type,actor_id,operation_id)
            VALUES(@bill,@tenant,@outlet,@version,@event,@actor,@op)
            """, [("bill", billId), ("version", next), ("event", eventType), ("actor", actor), ("op", operationId)]);
        try { await cmd.ExecuteNonQueryAsync(ct); }
        catch (PostgresException e) when (e.SqlState == PostgresErrorCodes.UniqueViolation) { }
    }
}
