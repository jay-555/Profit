using System.Data;
using System.Text.Json;
using HospitalityOS.Application.Billing;
using HospitalityOS.Domain.Constants;
using Npgsql;
using NpgsqlTypes;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed partial class BillingRepository : ISalesReturns
{
    /// <summary>Leaves out the refund rows made by a sales return, where the return is already counted on its own.</summary>
    internal const string NotASalesReturnSql = "AND id NOT IN (SELECT correction_id FROM public.restaurant_sales_return_refunds)";

    private sealed record PaidLine(Guid Id, Guid Item, string Name, int Units, bool Share, long TotalMinor, ReturnTax[] Taxes, int Returned, bool Corrected);
    private sealed record PaidMoney(Guid Id, string Method, long LeftMinor);
    private sealed record PaidBill(string Number, string? Series, string Status, DateTimeOffset IssuedAt, long TotalMinor, long RoundingMinor,
        IReadOnlyList<PaidLine> Lines, IReadOnlyList<PaidMoney> Payments)
    {
        public long RefundableMinor => Payments.Sum(p => p.LeftMinor);
        public string? Blocked => Status != "paid" ? "return_not_paid"
            : !SalesReturnRules.WithinGstWindow(IssuedAt, DateTimeOffset.UtcNow) ? "return_too_late"
            : Lines.All(l => l.TotalMinor == 0) ? "return_free"
            : Lines.All(l => l.TotalMinor == 0 || l.Corrected || l.Returned == l.Units) ? "return_nothing_left"
            : RefundableMinor == 0 ? "return_exceeds_paid" : null;
    }

    public Task<BillingResult<SalesReturnView>> ReturnsAsync(BillingScope scope, Guid billId, CancellationToken ct)
        => WithRequestScope<SalesReturnView>(scope, [Permissions.BillingRead], IsolationLevel.RepeatableRead, async tx =>
        {
            if (!await ReturnsReadyAsync(tx, scope, ct)) return new(BillingOutcome.Conflict, ErrorCode: "returns_unavailable");
            if (await ReadPaidBillAsync(tx, scope, billId, false, ct) is not { } bill) return new(BillingOutcome.NotFound, ErrorCode: "bill_not_found");
            var lines = bill.Lines.Select(l => new ReturnableLine(l.Id, l.Item, l.Name, l.Units, l.Share, l.Returned, l.TotalMinor,
                l.Corrected || l.TotalMinor == 0 ? [] : Enumerable.Range(1, l.Units - l.Returned)
                    .Select(n => SalesReturnRules.Amounts(l.TotalMinor, l.Taxes, l.Units, l.Returned, n).TotalMinor).ToArray())).ToArray();
            var most = bill.Payments.OrderByDescending(p => p.LeftMinor).Select(p => RefundWay(p.Method)).FirstOrDefault() ?? "cash";
            return new(BillingOutcome.Success, new(billId, bill.Number, bill.IssuedAt, bill.TotalMinor, bill.RoundingMinor, bill.RefundableMinor,
                bill.Blocked, most, lines, await SavedReturnsAsync(tx, scope, "r.bill_id=@key", billId, ct)));
        }, ct);

    public Task<BillingResult<SalesReturn>> ReturnAsync(BillingScope scope, Guid billId, SalesReturnRequest request, CancellationToken ct)
    {
        if (billId == Guid.Empty || !SalesReturnRules.Valid(request))
            return Task.FromResult(new BillingResult<SalesReturn>(BillingOutcome.Invalid, ErrorCode: "invalid_return"));

        return WithRequestScope<SalesReturn>(scope, [Permissions.BillingRead, Permissions.BillingCheckout, Permissions.PaymentsCollect],
            IsolationLevel.ReadCommitted, async tx =>
        {
            NpgsqlCommand Sql(string sql, params (string Name, object Value)[] args)
            {
                var cmd = ScopedCommand(tx, scope, sql);
                foreach (var (name, value) in args) cmd.Parameters.AddWithValue(name, value);
                return cmd;
            }
            if (!await ReturnsReadyAsync(tx, scope, ct)) return new(BillingOutcome.Conflict, ErrorCode: "returns_unavailable");

            // Money going out always takes two people, managers and owners included.
            if (request.ApprovedBy is not { } approver) return new(BillingOutcome.Forbidden, ErrorCode: "approval_required");
            if (approver == scope.ActorId) return new(BillingOutcome.Forbidden, ErrorCode: "approval_same_person");
            if (!await HoldsAsync(tx, scope, approver, Permissions.OrdersCancel, ct) || !await HoldsAsync(tx, scope, approver, Permissions.BillingCheckout, ct))
                return new(BillingOutcome.Forbidden, ErrorCode: "approval_invalid");

            // Locked first, so two tills cannot return the same dish, and a repeated tap waits for the first one.
            if (await ReadPaidBillAsync(tx, scope, billId, true, ct) is not { } bill) return new(BillingOutcome.NotFound, ErrorCode: "bill_not_found");
            var note = string.IsNullOrWhiteSpace(request.Note) ? null : request.Note.Trim();
            var hash = Digest(new { billId, lines = request.Lines.OrderBy(l => l.BillLineId), request.ReasonCode, note, request.RefundMethod, request.ExpectedTotalMinor });
            await using (var prior = Sql("SELECT request_hash FROM public.restaurant_sales_returns WHERE tenant_id=@tenant AND outlet_id=@outlet AND operation_id=@op", ("op", request.OperationId)))
                if (await prior.ExecuteScalarAsync(ct) is string saved)
                    return saved == hash
                        ? new(BillingOutcome.Success, (await SavedReturnsAsync(tx, scope, "r.operation_id=@key", request.OperationId, ct)).Single())
                        : new(BillingOutcome.Conflict, ErrorCode: "operation_conflict");
            if (bill.Blocked is { } blocked) return new(BillingOutcome.Conflict, ErrorCode: blocked);

            var known = bill.Lines.ToDictionary(l => l.Id);
            var back = new List<SalesReturnLine>();
            foreach (var pick in request.Lines)
            {
                if (!known.TryGetValue(pick.BillLineId, out var line)) return new(BillingOutcome.NotFound, ErrorCode: "return_line_not_found");
                if (line.Corrected || line.TotalMinor == 0 || pick.Quantity > line.Units - line.Returned) return new(BillingOutcome.Conflict, ErrorCode: "return_changed");
                var amounts = SalesReturnRules.Amounts(line.TotalMinor, line.Taxes, line.Units, line.Returned, pick.Quantity);
                back.Add(new(line.Id, line.Item, line.Name, pick.Quantity, amounts.TaxableMinor, amounts.TotalMinor, amounts.Taxes));
            }
            // The bill's round-off goes back only with the last dish, so a full return is exactly what the guest paid.
            var counts = request.Lines.ToDictionary(l => l.BillLineId, l => l.Quantity);
            var everything = bill.Lines.All(l => l.TotalMinor == 0 || (!l.Corrected && l.Returned + counts.GetValueOrDefault(l.Id) == l.Units));
            var rounding = everything ? bill.RoundingMinor : 0;
            var taxable = back.Sum(l => l.TaxableMinor);
            var tax = back.Sum(l => l.TaxComponents.Sum(t => t.AmountMinor));
            var total = checked(taxable + tax + rounding);
            if (total != request.ExpectedTotalMinor) return new(BillingOutcome.Conflict, ErrorCode: "return_changed");
            if (total <= 0) return new(BillingOutcome.Conflict, ErrorCode: "return_nothing_left");
            if (total > bill.RefundableMinor) return new(BillingOutcome.Conflict, ErrorCode: "return_exceeds_paid");
            if (string.IsNullOrWhiteSpace(bill.Series)) return new(BillingOutcome.Unavailable, ErrorCode: "snapshot_unavailable");

            var id = Guid.NewGuid();
            // CN/ABCDEF/000001 fits the 16 characters GST allows. Credit notes count on their own, apart from bills.
            var number = await AllocateNumberAsync(tx.Connection!, tx, scope.TenantId, scope.OutletId, "CN/" + bill.Series, ct, 6);
            await using (var add = Sql("""
                INSERT INTO public.restaurant_sales_returns(id,tenant_id,outlet_id,bill_id,credit_note_number,reason_code,note,refund_method,
                  taxable_minor,tax_minor,rounding_minor,total_minor,requested_by,approved_by,operation_id,request_hash)
                VALUES(@id,@tenant,@outlet,@bill,@number,@reason,@note,@method,@taxable,@tax,@rounding,@total,@actor,@approver,@op,@hash)
                """, ("id", id), ("bill", billId), ("number", number), ("reason", request.ReasonCode), ("method", request.RefundMethod),
                ("taxable", taxable), ("tax", tax), ("rounding", rounding), ("total", total), ("actor", scope.ActorId), ("approver", approver),
                ("op", request.OperationId), ("hash", hash)))
            {
                add.Parameters.AddWithValue("note", NpgsqlDbType.Text, (object?)note ?? DBNull.Value);
                await add.ExecuteNonQueryAsync(ct);
            }
            foreach (var line in back)
            {
                await using var add = Sql("""
                    INSERT INTO public.restaurant_sales_return_lines(return_id,bill_line_id,item_name,quantity,taxable_minor,tax_minor,total_minor,tax_components)
                    VALUES(@id,@line,@name,@quantity,@taxable,@tax,@total,CAST(@taxes AS jsonb))
                    """, ("id", id), ("line", line.BillLineId), ("name", line.Name), ("quantity", line.Quantity), ("taxable", line.TaxableMinor),
                    ("tax", line.TotalMinor - line.TaxableMinor), ("total", line.TotalMinor), ("taxes", JsonSerializer.Serialize(line.TaxComponents)));
                await add.ExecuteNonQueryAsync(ct);
            }

            // The same approved refund records the older refund tool makes, so refund limits, points, reports and the activity log all count it.
            var words = $"{number} · {SalesReturnRules.Words(request.ReasonCode, note)}";
            var left = total;
            foreach (var payment in bill.Payments.OrderBy(p => RefundWay(p.Method) == request.RefundMethod ? 0 : 1).ThenByDescending(p => p.LeftMinor).ThenBy(p => p.Id))
            {
                var amount = Math.Min(left, payment.LeftMinor);
                if (amount == 0) continue;
                left -= amount;
                var correction = Guid.NewGuid();
                await using (var ask = Sql("""
                    INSERT INTO public.restaurant_financial_corrections(id,tenant_id,outlet_id,bill_id,kind,status,reason,amount_minor,payment_id,requested_by,operation_id,request_hash)
                    VALUES(@id,@tenant,@outlet,@bill,'refund','pending',@reason,@amount,@payment,@actor,@op,@hash)
                    """, ("id", correction), ("bill", billId), ("reason", words), ("amount", amount), ("payment", payment.Id), ("actor", scope.ActorId),
                    ("op", Guid.NewGuid()), ("hash", hash)))
                    await ask.ExecuteNonQueryAsync(ct);
                await using (var link = Sql("INSERT INTO public.restaurant_sales_return_refunds(correction_id,return_id) VALUES(@id,@return)", ("id", correction), ("return", id)))
                    await link.ExecuteNonQueryAsync(ct);
                await using var approve = Sql("UPDATE public.restaurant_financial_corrections SET status='approved',approved_by=@approver,approved_at=now() WHERE id=@id AND tenant_id=@tenant AND outlet_id=@outlet",
                    ("id", correction), ("approver", approver));
                await approve.ExecuteNonQueryAsync(ct);
            }
            if (left != 0) throw new InvalidOperationException("The refund was not fully matched to payments.");
            await LoyaltyLedger.CorrectAsync(tx, scope, billId, ct);
            return new(BillingOutcome.Created, (await SavedReturnsAsync(tx, scope, "r.id=@key", id, ct)).Single());
        }, ct);
    }

    /// <summary>Card, UPI, cash or other: how staff give back money that was taken with this payment type.</summary>
    private static string RefundWay(string method) => method switch
    {
        "cash" => "cash", "upi" => "upi", "card" or "debit_card" or "credit_card" => "card", _ => "other"
    };

    private static async Task<bool> ReturnsReadyAsync(NpgsqlTransaction tx, BillingScope scope, CancellationToken ct)
    {
        await using var cmd = ScopedCommand(tx, scope, "SELECT to_regclass('public.restaurant_sales_return_refunds') IS NOT NULL");
        return await cmd.ExecuteScalarAsync(ct) is true;
    }

    private static async Task<PaidBill?> ReadPaidBillAsync(NpgsqlTransaction tx, BillingScope scope, Guid billId, bool forWrite, CancellationToken ct)
    {
        NpgsqlCommand Sql(string sql)
        {
            var cmd = ScopedCommand(tx, scope, sql);
            cmd.Parameters.AddWithValue("bill", billId);
            return cmd;
        }
        var bill = default(PaidBill);
        await using (var cmd = Sql("""
            SELECT bill_number,receipt_snapshot->>'Series',status,issued_at,total_minor,rounding_minor FROM public.restaurant_bills
            WHERE id=@bill AND tenant_id=@tenant AND outlet_id=@outlet AND superseded_at IS NULL
            """ + (forWrite ? " FOR UPDATE" : "")))
        await using (var reader = await cmd.ExecuteReaderAsync(ct))
            if (await reader.ReadAsync(ct))
                bill = new(reader.GetString(0), reader.IsDBNull(1) ? null : reader.GetString(1), reader.GetString(2),
                    reader.GetFieldValue<DateTimeOffset>(3), reader.GetInt64(4), reader.GetInt64(5), [], []);
        if (bill is null) return null;
        if (forWrite)
        {
            // The older refund tool locks the payment, so this waits for one that is being saved.
            await using var hold = Sql("SELECT id FROM public.restaurant_bill_payments WHERE bill_id=@bill AND tenant_id=@tenant AND outlet_id=@outlet ORDER BY id FOR UPDATE");
            await hold.ExecuteNonQueryAsync(ct);
        }
        var lines = new List<PaidLine>();
        await using (var cmd = Sql("""
            SELECT l.id,l.order_item_id,l.item_name||COALESCE(' ('||l.variant_name||')',''),CASE WHEN l.split_share THEN 1 ELSE l.quantity END,l.split_share,l.total_minor,
              COALESCE((SELECT jsonb_agg(jsonb_build_object('Code',c.code,'RateBps',c.rate_bps,'AmountMinor',c.amount_minor) ORDER BY c.code)
                FROM public.restaurant_bill_tax_components c WHERE c.bill_line_id=l.id),'[]'::jsonb)::text,
              COALESCE((SELECT sum(x.quantity) FROM public.restaurant_sales_return_lines x WHERE x.bill_line_id=l.id),0)::int,
              EXISTS(SELECT FROM public.restaurant_financial_corrections f WHERE f.bill_id=l.bill_id AND f.order_item_id=l.order_item_id AND f.kind IN ('void','comp'))
            FROM public.restaurant_bill_lines l WHERE l.bill_id=@bill AND l.tenant_id=@tenant AND l.outlet_id=@outlet ORDER BY l.order_item_id
            """))
        await using (var reader = await cmd.ExecuteReaderAsync(ct))
            while (await reader.ReadAsync(ct))
                lines.Add(new(reader.GetGuid(0), reader.GetGuid(1), reader.GetString(2), reader.GetInt32(3), reader.GetBoolean(4), reader.GetInt64(5),
                    JsonSerializer.Deserialize<ReturnTax[]>(reader.GetString(6))!, reader.GetInt32(7), reader.GetBoolean(8)));
        var payments = new List<PaidMoney>();
        await using (var cmd = Sql("""
            SELECT p.id,p.method,p.amount_minor-COALESCE((SELECT sum(f.amount_minor) FROM public.restaurant_financial_corrections f WHERE f.payment_id=p.id AND f.kind='refund'),0)::bigint
            FROM public.restaurant_bill_payments p WHERE p.bill_id=@bill AND p.tenant_id=@tenant AND p.outlet_id=@outlet AND p.method<>'due'
            """))
        await using (var reader = await cmd.ExecuteReaderAsync(ct))
            while (await reader.ReadAsync(ct)) payments.Add(new(reader.GetGuid(0), reader.GetString(1), Math.Max(0, reader.GetInt64(2))));
        return bill with { Lines = lines, Payments = payments };
    }

    private static async Task<IReadOnlyList<SalesReturn>> SavedReturnsAsync(NpgsqlTransaction tx, BillingScope scope, string which, Guid key, CancellationToken ct)
    {
        await using var cmd = ScopedCommand(tx, scope, $"""
            SELECT r.id,r.credit_note_number,r.created_at,r.reason_code,r.note,r.refund_method,r.taxable_minor,r.tax_minor,r.rounding_minor,r.total_minor,
              (SELECT jsonb_agg(jsonb_build_object('BillLineId',x.bill_line_id,'OrderItemId',l.order_item_id,'Name',x.item_name,'Quantity',x.quantity,
                 'TaxableMinor',x.taxable_minor,'TotalMinor',x.total_minor,'TaxComponents',x.tax_components) ORDER BY l.order_item_id)
               FROM public.restaurant_sales_return_lines x JOIN public.restaurant_bill_lines l ON l.id=x.bill_line_id WHERE x.return_id=r.id)::text
            FROM public.restaurant_sales_returns r WHERE r.tenant_id=@tenant AND r.outlet_id=@outlet AND {which} ORDER BY r.created_at,r.id
            """);
        cmd.Parameters.AddWithValue("key", key);
        var saved = new List<SalesReturn>();
        await using var reader = await cmd.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
            saved.Add(new(reader.GetGuid(0), reader.GetString(1), reader.GetFieldValue<DateTimeOffset>(2), reader.GetString(3),
                reader.IsDBNull(4) ? null : reader.GetString(4), reader.GetString(5), reader.GetInt64(6), reader.GetInt64(7), reader.GetInt64(8), reader.GetInt64(9),
                JsonSerializer.Deserialize<SalesReturnLine[]>(reader.GetString(10))!));
        return saved;
    }

    /// <summary>Whether another person may do something at this outlet, without ending the transaction when they may not.</summary>
    private static async Task<bool> HoldsAsync(NpgsqlTransaction tx, BillingScope scope, Guid person, string permission, CancellationToken ct)
    {
        await tx.SaveAsync("approver_permission", ct);
        try
        {
            await LiveDiningRepository.Authorize(tx.Connection!, tx, scope.TenantId, scope.OutletId, person, permission, ct);
            await tx.ReleaseAsync("approver_permission", ct);
            return true;
        }
        catch (HospitalityOS.Application.Abstractions.Tenancy.LiveDiningAccessException)
        {
            await tx.RollbackAsync("approver_permission", ct);
            return false;
        }
    }
}
