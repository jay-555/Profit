using System.Data;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed partial class BillingRepository : ISessionBillQuotes
{
    /// <summary>Open items are saved under the default food category, so they are quoted under it too.</summary>
    private const string OpenItemTaxCategory = "food";

    public Task<BillingResult<BillQuote>> QuoteAsync(BillingScope scope, BillQuoteRequest request, CancellationToken ct)
    {
        if (!BillQuotePolicy.Valid(request))
            return Task.FromResult(new BillingResult<BillQuote>(BillingOutcome.Invalid));
        // RepeatableRead so the order and the menu are read as one picture. Nothing is written or locked.
        return WithRequestScope<BillQuote>(scope, CashierPermissions, IsolationLevel.RepeatableRead, async tx =>
        {
            var c = tx.Connection!;
            var taxRules = await OutletTaxRules.LoadAsync(c, tx, configuration, scope.TenantId, scope.OutletId, ct);
            if (!taxRules.IsConfigured) return new(BillingOutcome.Unavailable);
            var rules = await LoadRulesAsync(c, tx, scope.TenantId, ct);
            var lines = new List<CheckoutLine>();
            bool Add(long unit, long modifiers, int quantity, string category)
            {
                if (taxRules.Find(category) is not { } policy) return false;
                lines.Add(new(new(Guid.NewGuid(), unit, modifiers, quantity, policy), false));
                return true;
            }

            if (request.SessionId is Guid session)
            {
                await using (var open = ScopedCommand(tx, scope, """
                    SELECT closed_at IS NULL FROM public.dining_sessions
                    WHERE id=@session AND tenant_id=@tenant AND outlet_id=@outlet
                    """))
                {
                    open.Parameters.AddWithValue("session", session);
                    var found = await open.ExecuteScalarAsync(ct);
                    if (found is null) return new(BillingOutcome.NotFound);
                    if (found is not true) return new(BillingOutcome.Conflict, ErrorCode: "closed");
                }
                await using var items = ScopedCommand(tx, scope, """
                    SELECT i.unit_price, i.quantity, i.tax_category,
                        coalesce((SELECT sum(m.unit_price) FROM public.restaurant_order_item_modifiers m
                            WHERE m.tenant_id=@tenant AND m.outlet_id=@outlet AND m.order_item_id=i.id),0)
                    FROM public.restaurant_order_items i
                    JOIN public.restaurant_orders r ON r.id=i.order_id AND r.tenant_id=i.tenant_id AND r.outlet_id=i.outlet_id
                    WHERE r.session_id=@session AND i.tenant_id=@tenant AND i.outlet_id=@outlet
                      AND i.voided_at IS NULL AND r.status IN ('draft','confirmed')
                    LIMIT 2001
                    """);
                items.Parameters.AddWithValue("session", session);
                await using var reader = await items.ExecuteReaderAsync(ct);
                while (await reader.ReadAsync(ct))
                    if (!Add(MinorUnits(reader.GetDecimal(0)), MinorUnits(reader.GetDecimal(3)), reader.GetInt32(1), reader.GetString(2)))
                        return new(BillingOutcome.Unavailable);
            }

            var ids = request.Lines.Where(l => l.MenuItemId is not null).Select(l => l.MenuItemId!.Value).Distinct().ToArray();
            var categories = new Dictionary<Guid, string>();
            if (ids.Length > 0)
            {
                await using var menu = new NpgsqlCommand(
                    "SELECT id, tax_category FROM public.menu_items WHERE tenant_id=@tenant AND id=ANY(@ids)", c, tx);
                menu.Parameters.AddWithValue("tenant", scope.TenantId);
                menu.Parameters.AddWithValue("ids", ids);
                await using var reader = await menu.ExecuteReaderAsync(ct);
                while (await reader.ReadAsync(ct)) categories.Add(reader.GetGuid(0), reader.GetString(1));
            }
            foreach (var line in request.Lines)
            {
                var category = OpenItemTaxCategory;
                if (line.MenuItemId is Guid id && !categories.TryGetValue(id, out category!)) return new(BillingOutcome.Invalid);
                if (!Add(line.UnitMinor, 0, line.Quantity, category)) return new(BillingOutcome.Unavailable);
            }

            if (lines.Count > 1000) return new(BillingOutcome.Unavailable);
            if (lines.Count == 0) return new(BillingOutcome.Success, new(0, 0, 0, 0));
            var result = CheckoutCalculator.Calculate(lines, null, 0, rules.Rounding);
            return new(BillingOutcome.Success, new(result.EnteredSubtotalMinor, result.Calculation.TaxMinor, result.RoundingMinor, result.PayableMinor));
        }, ct);
    }
}
