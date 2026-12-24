using System.Data;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Domain.Constants;
using Microsoft.Extensions.Configuration;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed partial class BillingRepository : ISessionPayableRepository
{
    // One statement gives the complete financial snapshot after the authorization locks.
    // Left joins retain empty sessions and drafts. No KOT join or ticket fan-out.
    private const string EstimateSql = """
        WITH sessions AS (
            SELECT id, closed_at FROM public.dining_sessions
            WHERE tenant_id=@tenant AND outlet_id=@outlet AND id=@session
        ), rounds AS (
            SELECT id, version, status, currency FROM public.restaurant_orders
            WHERE tenant_id=@tenant AND outlet_id=@outlet AND session_id=@session
        ), items AS (
            SELECT i.id, i.order_id, i.unit_price, i.quantity, i.tax_category
            FROM public.restaurant_order_items i JOIN rounds r ON r.id=i.order_id
            WHERE i.tenant_id=@tenant AND i.outlet_id=@outlet AND i.voided_at IS NULL AND r.status IN ('draft','confirmed')
        )
        SELECT statement_timestamp(), s.closed_at IS NULL,
            EXISTS (SELECT 1 FROM public.restaurant_bill_orders b JOIN rounds billed ON billed.id=b.order_id
                    JOIN public.restaurant_bills h ON h.id=b.bill_id
                    WHERE b.tenant_id=@tenant AND b.outlet_id=@outlet AND h.superseded_at IS NULL),
            (SELECT count(*) FROM rounds), (SELECT count(*) FROM items),
            r.id, r.version, r.status, r.currency, i.id, i.unit_price, i.quantity, i.tax_category,
            coalesce((SELECT sum(m.unit_price) FROM public.restaurant_order_item_modifiers m
                WHERE m.tenant_id=@tenant AND m.outlet_id=@outlet AND m.order_item_id=i.id),0)
        FROM sessions s LEFT JOIN rounds r ON true LEFT JOIN items i ON i.order_id=r.id
        ORDER BY r.id, i.id
        """;

    public async Task<BillingResult<SessionEstimate>> EstimateAsync(BillingScope scope, Guid sessionId, CancellationToken ct)
    {
        if (!Permissions.All.Contains(Permissions.DiningPayableRead)) return new(BillingOutcome.Forbidden);
        try
        {
            var cs = configuration.GetConnectionString("DefaultConnection");
            if (string.IsNullOrWhiteSpace(cs)) return new(BillingOutcome.Unavailable);
            await using var c = new NpgsqlConnection(cs);
            await c.OpenAsync(ct);
            await using var tx = await c.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
            foreach (var permission in new[] { Permissions.TablesRead, Permissions.OrdersRead, Permissions.DiningPayableRead })
                await LiveDiningRepository.Authorize(c, tx, scope.TenantId, scope.OutletId, scope.ActorId, permission, ct);

            return await ReadEstimateAsync(c, tx, scope, sessionId, ct);
        }
        catch (LiveDiningAccessException) { return new(BillingOutcome.Forbidden); }
        catch (Exception ex) when (ex is NpgsqlException or InvalidOperationException or ArgumentException
            or OverflowException or InvalidCastException)
        {
            return new(BillingOutcome.Unavailable);
        }
    }

    private static long MinorUnits(decimal price)
    {
        var minor = price * 100m;
        if (minor != decimal.Truncate(minor)) throw new InvalidOperationException("Fractional paise.");
        return checked((long)minor);
    }

    private async Task<BillingResult<SessionEstimate>> ReadEstimateAsync(NpgsqlConnection c,
        NpgsqlTransaction tx, BillingScope scope, Guid sessionId, CancellationToken ct,
        Action<IReadOnlyList<DiningRound>, CheckoutCalculation?, BillingRules>? capture = null)
    {
        await using var cmd = new NpgsqlCommand(EstimateSql, c, tx);
        cmd.Parameters.AddWithValue("tenant", scope.TenantId);
        cmd.Parameters.AddWithValue("outlet", scope.OutletId);
        cmd.Parameters.AddWithValue("session", sessionId);
        var policy = configuration.GetSection($"Billing:Policies:{scope.TenantId:D}:{scope.OutletId:D}");
        var rules = await LoadRulesAsync(c, tx, scope.TenantId, ct);
        await using var reader = await cmd.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct)) return new(BillingOutcome.NotFound);
        if (!reader.GetBoolean(1) || reader.GetBoolean(2)) return new(BillingOutcome.Conflict);
        if (!string.Equals(policy["Approved"], "true", StringComparison.OrdinalIgnoreCase))
            return new(BillingOutcome.Unavailable);

        var asOf = reader.GetFieldValue<DateTimeOffset>(0);
        var expected = checked((int)reader.GetInt64(3));
        var expectedLines = reader.GetInt64(4);
        if (expectedLines > 2000) return new(BillingOutcome.Unavailable);
        var rounds = new List<DiningRound>();
        var lines = new List<GstInputLine>();
        do
        {
            if (reader.IsDBNull(5)) break;
            var id = reader.GetGuid(5);
            if (rounds.Count == 0 || rounds[^1].OrderId != id)
            {
                if (reader.GetString(7) == "completed") return new(BillingOutcome.Conflict);
                lines = new();
                rounds.Add(new(sessionId, id, reader.GetInt64(6), reader.GetString(7), reader.GetString(8), lines));
            }
            if (reader.IsDBNull(9)) continue;
            var tax = ReadTaxPolicy(policy, reader.GetString(12));
            if (tax is null) return new(BillingOutcome.Unavailable);
            lines.Add(new(reader.GetGuid(9), MinorUnits(reader.GetDecimal(10)), MinorUnits(reader.GetDecimal(13)),
                reader.GetInt32(11), tax));
        } while (await reader.ReadAsync(ct));

        if (rounds.Sum(r => r.Items.Count) != expectedLines) return new(BillingOutcome.Unavailable);
        var (estimate, checkout) = SessionPayableCalculator.Snapshot(sessionId, asOf, true, false, expected, rounds, rules.Rounding);
        capture?.Invoke(rounds, checkout, rules);
        return new(BillingOutcome.Success, estimate);
    }
}
