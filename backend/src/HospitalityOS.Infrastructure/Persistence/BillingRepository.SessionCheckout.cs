using System.Data;
using System.Security.Cryptography;
using System.Text.Json;
using HospitalityOS.Application.Billing;
using HospitalityOS.Domain.Constants;
using Microsoft.Extensions.Configuration;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed partial class BillingRepository : ISessionCheckout
{
    public Task<BillingResult<SessionInvoice>> PreviewSessionAsync(BillingScope scope, Guid session,
        SessionPreviewRequest request, CancellationToken ct) =>
        CheckoutSessionAsync(scope, session, request.RequestId, request.ExpectedRevision, null, request.Discount, request.CouponCode,
            request.CustomerTagId, request.AutoTagDiscount, request.RedeemPoints, ct);

    public Task<BillingResult<SessionInvoice>> IssueSessionAsync(BillingScope scope, Guid session,
        SessionIssueRequest request, CancellationToken ct) =>
        CheckoutSessionAsync(scope, session, request.RequestId, null, request, request.Discount, request.CouponCode,
            request.CustomerTagId, false, request.RedeemPoints, ct);

    private Task<BillingResult<SessionInvoice>> CheckoutSessionAsync(BillingScope scope, Guid session,
        Guid requestId, string? expected, SessionIssueRequest? issue, SessionDiscount? discount, string? couponCode,
        Guid? tagId, bool autoTag, long? redeem, CancellationToken ct)
    {
        var tagged = tagId is not null || autoTag;
        if ((tagged || redeem is not null) && (discount is not null || !string.IsNullOrWhiteSpace(couponCode)) || (tagged && redeem is not null))
            return Task.FromResult(new BillingResult<SessionInvoice>(BillingOutcome.Invalid, ErrorCode: "one_discount_only"));
        if (discount is not null && ToRule(discount) is null)
            return Task.FromResult(new BillingResult<SessionInvoice>(BillingOutcome.Invalid, ErrorCode: "invalid_discount"));
        if (!string.IsNullOrWhiteSpace(couponCode) && CouponCodes.Normalize(couponCode) is null)
            return Task.FromResult(new BillingResult<SessionInvoice>(BillingOutcome.Conflict, ErrorCode: "coupon_invalid"));
        var normalizedCoupon = CouponCodes.Normalize(couponCode);
        if (session == Guid.Empty || requestId == Guid.Empty ||
            (issue is null ? expected is not { Length: 64 } || !expected.All(char.IsAsciiHexDigitUpper)
                : issue.OperationId == Guid.Empty || issue.PreviewFingerprint is not { Length: 64 }
                    || !issue.PreviewFingerprint.All(char.IsAsciiHexDigitLower)))
            return Task.FromResult(new BillingResult<SessionInvoice>(BillingOutcome.Invalid));

        return WithRequestScope<SessionInvoice>(scope, [Permissions.BillingRead, Permissions.BillingCheckout], IsolationLevel.ReadCommitted,
            tx => CheckoutInAsync(tx, scope, session, requestId, expected, issue, discount, normalizedCoupon, tagId, autoTag, redeem, null, ct), ct);
    }

    /// <summary>
    /// Previews or issues the bill inside the caller's transaction, after the caller authorized the actor. The caller commits.
    /// With <paramref name="free"/> it issues a bill with everything taken off; the caller has checked who approved that.
    /// </summary>
    private async Task<BillingResult<SessionInvoice>> CheckoutInAsync(NpgsqlTransaction tx, BillingScope scope, Guid session,
        Guid requestId, string? expected, SessionIssueRequest? issue, SessionDiscount? discount, string? normalizedCoupon,
        Guid? tagId, bool autoTag, long? redeem, ComplimentaryRequest? free, CancellationToken ct)
    {
        var tagged = tagId is not null || autoTag;
        var operation = issue?.OperationId ?? free?.OperationId;
        if (free is not null) discount = new(DiscountKind.Percentage, 10000, ComplimentaryRules.Words(free.ReasonCode, free.Note));
        var c = tx.Connection!;
        await LiveDiningRepository.LockOutlet(c, tx, scope.TenantId, scope.OutletId, scope.ActorId, ct);
        NpgsqlCommand Sql(string sql, params (string Name, object Value)[] args)
        {
            var cmd = ScopedCommand(tx, scope, sql);
            cmd.Parameters.AddWithValue("session", session);
            cmd.Parameters.AddWithValue("request", requestId);
            foreach (var a in args) cmd.Parameters.AddWithValue(a.Name, a.Value);
            return cmd;
        }
        // The approver is left out, so a retry approved by someone else is still the same free bill.
        var hash = free is null ? Digest(new { scope, session, issue }) : Digest(new { scope, session, free = free with { ApprovedBy = null } });
        if (operation is { } op)
        {
            await using var replay = Sql("""
                SELECT request_hash,policy_snapshot->>'SessionInvoice' FROM public.restaurant_bills
                WHERE tenant_id=@tenant AND outlet_id=@outlet AND operation_id=@op
                """, ("op", op));
            await using var prior = await replay.ExecuteReaderAsync(ct);
            if (await prior.ReadAsync(ct))
            {
                if (prior.GetString(0) != hash || prior.IsDBNull(1))
                    return new(BillingOutcome.Conflict, ErrorCode: "operation_conflict");
                var original = JsonSerializer.Deserialize<SessionInvoice>(prior.GetString(1));
                return original is null ? new(BillingOutcome.Unavailable) : new(BillingOutcome.Success, original);
            }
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
        await using (var orders = Sql("SELECT id FROM public.restaurant_orders WHERE session_id=@session ORDER BY id FOR UPDATE"))
            await orders.ExecuteNonQueryAsync(ct);
        await using (var tickets = Sql("""
            SELECT k.id FROM public.restaurant_kot_tickets k JOIN public.restaurant_orders o ON o.id=k.order_id
            WHERE o.session_id=@session ORDER BY k.id FOR UPDATE OF k
            """)) await tickets.ExecuteNonQueryAsync(ct);
        await using var pending = Sql("""
            SELECT revision FROM public.session_bill_requests
            WHERE id=@request AND session_id=@session AND tenant_id=@tenant AND outlet_id=@outlet
              AND status='pending' FOR UPDATE
            """);
        if (await pending.ExecuteScalarAsync(ct) is not string revision || (expected is not null && revision != expected))
            return new(BillingOutcome.Conflict, ErrorCode: "stale_request");
        await using var readiness = Sql("SELECT public.bill_request_blocker(@session)");
        if (await readiness.ExecuteScalarAsync(ct) is string blocker)
            return new(BillingOutcome.Conflict, ErrorCode: blocker);
        if (await LiveDiningRepository.CustomerRequiredAsync(c, tx, scope.TenantId, scope.OutletId, session, ct))
            return new(BillingOutcome.Conflict, ErrorCode: "customer_required");

        IReadOnlyList<DiningRound> rounds = [];
        CheckoutCalculation? checkout = null;
        var rules = BillingRules.Legacy;
        var estimate = await ReadEstimateAsync(c, tx, scope, session, ct,
            (r, result, read) => (rounds, checkout, rules) = (r, result, read));
        if (estimate.Data is null) return new(estimate.Outcome, ErrorCode: "estimate_unavailable");
        if (checkout is null || estimate.Data.Revision != revision)
            return new(BillingOutcome.Conflict, ErrorCode: "stale_revision");
        var rule = discount is null ? null : ToRule(discount);
        if (rule is not null)
        {
            try { checkout = SessionPayableCalculator.Checkout(rounds, rule, rules.Rounding); }
            catch (ArgumentException) { return new(BillingOutcome.Invalid, ErrorCode: "invalid_discount"); }
            if (free is null && await DiscountBlockerAsync(c, tx, scope, rules, rule, checkout, normalizedCoupon, ct) is { } blocked)
                return new(blocked is "coupons_unavailable" ? BillingOutcome.Unavailable : BillingOutcome.Conflict, ErrorCode: blocked);
        }
        else if (normalizedCoupon is not null)
            return new(BillingOutcome.Conflict, ErrorCode: "coupon_mismatch");

        TagOffer? tag = null;
        if (tagged)
        {
            foreach (var offer in await TagOffersAsync(c, tx, scope, session, tagId, checkout.EnteredSubtotalMinor, ct))
            {
                var discounted = SessionPayableCalculator.Checkout(rounds, ToRule(offer.Discount), rules.Rounding);
                if (discounted.DiscountMinor <= (tag is null ? 0 : checkout.DiscountMinor)) continue;
                (tag, checkout) = (offer, discounted);
            }
            // The cashier limit does not apply: the owner set this discount, as with coupons.
            if (tag is not null) (discount, rule) = (tag.Discount, ToRule(tag.Discount));
            else if (tagId is not null) return new(BillingOutcome.Conflict, ErrorCode: "tag_discount_changed");
        }

        var loyalty = operation is null || redeem is not null ? await LoyaltyLedger.VisitAsync(tx, scope, session, operation is not null, ct) : null;
        var usable = loyalty?.Rules.Usable(loyalty.Value.Balance, checkout.EnteredSubtotalMinor) ?? 0;
        if (redeem is long points)
        {
            if (loyalty is null || points > usable || points < loyalty.Value.Rules.MinRedeemPoints)
                return new(BillingOutcome.Conflict, ErrorCode: "points_changed");
            // Like a tag, points skip the cashier limit: the owner set what they are worth.
            discount = new(DiscountKind.Fixed, points * loyalty.Value.Rules.PointValueMinor);
            rule = ToRule(discount);
            checkout = SessionPayableCalculator.Checkout(rounds, rule, rules.Rounding);
        }

        // ReadEstimate rejects previously covered rounds. The blocker checked all locked tickets.
        var coverage = InvoiceCoveragePolicy.Resolve(SessionBillingMode.Consolidated, session, true, null,
            rounds.Count, rounds.Select(r => new InvoiceRound(session, r.OrderId, r.Version, r.Status, false, true)).ToArray());
        if (coverage.Data is null) return new(coverage.Outcome, ErrorCode: coverage.ErrorCode);
        var lines = await SessionLinesAsync(tx, scope, session, rounds, checkout, rule is not null, ct);
        var totals = new BillTotals(checkout.EnteredSubtotalMinor, checkout.DiscountMinor,
            checkout.Calculation.ServiceMinor, checkout.Calculation.TaxableMinor, checkout.Calculation.TaxMinor,
            checkout.RoundingMinor, checkout.PayableMinor);
        var taxRules = await OutletTaxRules.LoadAsync(c, tx, configuration, scope.TenantId, scope.OutletId, ct);
        if (await ReadSellerAsync(c, tx, scope, taxRules, ct) is not { } seller) return new(BillingOutcome.Unavailable);
        await using (var preferences = Sql("SELECT id FROM public.tenants WHERE id=@tenant FOR SHARE"))
            await preferences.ExecuteNonQueryAsync(ct);
        var receipt = await CaptureReceiptLayoutAsync(c, tx, scope.TenantId, scope.OutletId, seller, ct);
        var draft = new SessionInvoice(session, requestId, revision, "INR", CheckoutCalculator.CalculationVersion,
            coverage.Data, lines, totals, "", Discount: rule is null ? null : discount! with { Reason = discount!.Reason?.Trim() },
            CouponCode: rule is null ? null : normalizedCoupon,
            CustomerTagId: tag?.Id, CustomerTagName: tag?.Name, PointsUsed: redeem, Complimentary: free?.ReasonCode);
        var preview = draft with { PreviewFingerprint = Digest(new { scope, mode = "session", ready = true, draft, receipt }) };
        // The offer stays out of the fingerprint: earning points elsewhere must not make this bill stale.
        if (operation is not { } operationId)
            return new(BillingOutcome.Success, loyalty is not { } offer ? preview : preview with
            {
                PointsOffer = new(offer.Balance, usable, usable * offer.Rules.PointValueMinor, offer.Rules.MinRedeemPoints)
            });
        if (issue is not null && issue.PreviewFingerprint != preview.PreviewFingerprint)
            return new(BillingOutcome.Conflict, ErrorCode: "stale_preview");

        var number = await AllocateNumberAsync(c, tx, scope.TenantId, scope.OutletId, receipt.Series, ct);
        var id = Guid.NewGuid();
        var issued = preview with { BillId = id, BillNumber = number, IssuedBy = scope.ActorId, IssuedAt = DateTimeOffset.UtcNow };
        await using (var header = Sql("""
            INSERT INTO public.restaurant_bills(id,tenant_id,outlet_id,session_id,request_id,currency,
              bill_number,operation_id,request_hash,calculation_version,policy_snapshot,receipt_snapshot,
              subtotal_minor,discount_minor,service_minor,taxable_minor,tax_minor,rounding_minor,total_minor,issued_by,issued_at)
            VALUES(@id,@tenant,@outlet,@session,@request,'INR',@number,@op,@hash,@calc,CAST(@policy AS jsonb),
              CAST(@receipt AS jsonb),@subtotal,@discount,@service,@taxable,@tax,@rounding,@total,@actor,@at)
            """, ("id", id), ("number", number), ("op", operationId), ("hash", hash),
            ("calc", issued.CalculationVersion), ("policy", JsonSerializer.Serialize(new { SessionInvoice = issued })),
            ("receipt", JsonSerializer.Serialize(receipt)), ("subtotal", totals.SubtotalMinor),
            ("discount", totals.DiscountMinor), ("service", totals.ServiceMinor), ("taxable", totals.TaxableMinor),
            ("tax", totals.TaxMinor), ("rounding", totals.RoundingMinor), ("total", totals.TotalMinor),
            ("actor", scope.ActorId), ("at", issued.IssuedAt!.Value)))
            await header.ExecuteNonQueryAsync(ct);

        if (redeem is long used)
            await LoyaltyLedger.UseAsync(tx, scope, id, loyalty!.Value.Customer, used, totals.DiscountMinor, ct);

        var persisted = new List<CoveredOrder>();
        await using (var verify = Sql("SELECT order_id,order_version FROM public.restaurant_bill_orders WHERE bill_id=@id", ("id", id)))
        await using (var reader = await verify.ExecuteReaderAsync(ct))
            while (await reader.ReadAsync(ct)) persisted.Add(new(reader.GetGuid(0), reader.GetInt64(1)));
        if (!persisted.OrderBy(x => x.OrderId).SequenceEqual(issued.Coverage))
            return new(BillingOutcome.Conflict, ErrorCode: "coverage_changed");
        await WriteInvoiceLinesAsync(tx, scope, id, operationId, lines, ct);
        return new(BillingOutcome.Created, issued);
    }

    private static string Digest(object value) =>
        Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(value))).ToLowerInvariant();

    private static async Task<SessionBillLine[]> SessionLinesAsync(NpgsqlTransaction tx, BillingScope scope,
        Guid session, IReadOnlyList<DiningRound> rounds, CheckoutCalculation checkout, bool discounted, CancellationToken ct)
    {
        await using var cmd = ScopedCommand(tx, scope, """
            SELECT i.id,i.order_id,i.item_name,i.variant_name,
              COALESCE((SELECT jsonb_agg(jsonb_build_object('GroupName',m.group_name,
                'OptionName',m.option_name,'UnitMinor',(m.unit_price*100)::bigint) ORDER BY m.id)
                FROM public.restaurant_order_item_modifiers m WHERE m.order_item_id=i.id),'[]'::jsonb)::text,
              (SELECT to_jsonb(dish)->>'hsn_code' FROM public.menu_items dish WHERE dish.id=i.menu_item_id)
            FROM public.restaurant_order_items i JOIN public.restaurant_orders o ON o.id=i.order_id
            WHERE o.session_id=@session AND o.status='confirmed' AND i.tenant_id=@tenant AND i.outlet_id=@outlet AND i.voided_at IS NULL
            ORDER BY i.id
            """);
        cmd.Parameters.AddWithValue("session", session);
        var items = rounds.SelectMany(r => r.Items.Select(item => (r.OrderId, Item: item))).ToDictionary(x => x.Item.Id);
        var calculated = checkout.Calculation.Lines.ToDictionary(x => x.Id);
        var discounts = checkout.Discounts.ToDictionary(x => x.Id);
        var result = new List<SessionBillLine>();
        await using var reader = await cmd.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
        {
            var id = reader.GetGuid(0);
            var modifiers = JsonSerializer.Deserialize<BillModifierSnapshot[]>(reader.GetString(4))!;
            if (!items.TryGetValue(id, out var source) || source.OrderId != reader.GetGuid(1)
                || !calculated.Remove(id, out var x) || modifiers.Sum(m => m.UnitMinor) != source.Item.ModifierMinor)
                throw new InvalidOperationException("Order item snapshot changed.");
            var item = source.Item;
            result.Add(new(source.OrderId, new(id, reader.GetString(2), reader.IsDBNull(3) ? null : reader.GetString(3),
                item.Quantity, item.UnitMinor, item.ModifierMinor, modifiers, x.GrossMinor,
                discounts[id].ItemMinor, discounts[id].BillMinor, discounted,
                x.ServiceMinor, x.TaxableMinor, x.Components.Sum(t => t.AmountMinor), x.TotalMinor, x.Policy, x.Components,
                HsnCode: reader.IsDBNull(5) ? null : reader.GetString(5))));
        }
        if (calculated.Count != 0) throw new InvalidOperationException("Incomplete invoice.");
        return result.ToArray();
    }

    /// <summary>A typed table discount as a calculator rule, or null when it is not a usable discount.</summary>
    private static DiscountRule? ToRule(SessionDiscount discount) =>
        Enum.IsDefined(discount.Kind) && discount.Value > 0 && discount.Reason is null or { Length: <= 120 }
        && (discount.Kind == DiscountKind.Fixed ? discount.Value <= BillingCalculator.MaximumMinor : discount.Value <= 10000)
            ? new(discount.Kind, discount.Value) : null;
}
