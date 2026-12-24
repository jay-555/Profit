using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Domain.Constants;
using Microsoft.Extensions.Configuration;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed class ShiftCloseRepository(IConfiguration configuration) : IShiftCloseRepository
{
    public async Task<ShiftCloseResult> ReadAsync(Guid tenant, Guid outlet, Guid actor, DateOnly businessDate, long? cashCountedMinor, CancellationToken ct)
    {
        try
        {
            var connectionString = configuration.GetConnectionString("DefaultConnection");
            if (string.IsNullOrWhiteSpace(connectionString))
                return new(503, Error: "Shift close cannot reach the database right now. Try again shortly.", ErrorCode: "database_unavailable");
            if (cashCountedMinor is < 0)
                return new(400, Error: "Counted cash cannot be negative.", ErrorCode: "invalid_cash_count");
            // Npgsql only writes UTC offsets to timestamptz. Keep the IST business-day window, then convert.
            var start = new DateTimeOffset(businessDate.ToDateTime(TimeOnly.MinValue), TimeSpan.FromMinutes(330)).ToUniversalTime();
            var end = start.AddDays(1);
            await using var c = new NpgsqlConnection(connectionString);
            await c.OpenAsync(ct);
            await using var tx = await c.BeginTransactionAsync(ct);
            await LiveDiningRepository.Authorize(c, tx, tenant, outlet, actor, Permissions.BillingRead, ct);
            var payments = new List<(string Method, long AmountMinor)>();
            await using (var cmd = Sql(c, tx, tenant, outlet, """
                SELECT p.method, p.amount_minor
                FROM public.restaurant_bill_payments p
                JOIN public.restaurant_bills b ON b.id=p.bill_id AND b.tenant_id=p.tenant_id AND b.outlet_id=p.outlet_id
                WHERE p.tenant_id=@tenant AND p.outlet_id=@outlet AND b.superseded_at IS NULL AND b.issued_at>=@start AND b.issued_at<@end
                """, ("start", start), ("end", end)))
            await using (var reader = await cmd.ExecuteReaderAsync(ct))
            {
                while (await reader.ReadAsync(ct)) payments.Add((reader.GetString(0), reader.GetInt64(1)));
            }
            var open = 0;
            await using (var cmd = Sql(c, tx, tenant, outlet, """
                SELECT
                  (SELECT count(*) FROM public.restaurant_bills WHERE tenant_id=@tenant AND outlet_id=@outlet AND superseded_at IS NULL AND status IN ('issued','partially_paid'))
                  + (SELECT count(*) FROM public.restaurant_orders o WHERE o.tenant_id=@tenant AND o.outlet_id=@outlet AND o.status='confirmed'
                     AND NOT EXISTS (SELECT 1 FROM public.restaurant_bills b WHERE b.order_id=o.id AND b.tenant_id=o.tenant_id AND b.outlet_id=o.outlet_id))
                """))
            {
                open = Convert.ToInt32(await cmd.ExecuteScalarAsync(ct));
            }
            var items = new List<(string Name, int Quantity, long TotalMinor)>();
            await using (var cmd = Sql(c, tx, tenant, outlet, """
                SELECT l.item_name, sum(l.sold_quantity)::int, sum(l.total_minor)::bigint
                FROM public.restaurant_bill_lines l
                JOIN public.restaurant_bills b ON b.id=l.bill_id AND b.tenant_id=l.tenant_id AND b.outlet_id=l.outlet_id
                WHERE l.tenant_id=@tenant AND l.outlet_id=@outlet AND b.status='paid' AND b.superseded_at IS NULL AND b.issued_at>=@start AND b.issued_at<@end
                GROUP BY l.item_name ORDER BY sum(l.total_minor) DESC, l.item_name LIMIT 20
                """, ("start", start), ("end", end)))
            await using (var reader = await cmd.ExecuteReaderAsync(ct))
            {
                while (await reader.ReadAsync(ct)) items.Add((reader.GetString(0), reader.GetInt32(1), reader.GetInt64(2)));
            }
            var adjustments = new List<(string Kind, long AmountMinor, string Reason)>();
            var correctionsReady = true;
            await tx.SaveAsync("shift_corrections", ct);
            try
            {
                await using (var cmd = Sql(c, tx, tenant, outlet, """
                    SELECT kind, amount_minor, reason FROM public.restaurant_financial_corrections
                    WHERE tenant_id=@tenant AND outlet_id=@outlet AND status='approved' AND approved_at>=@start AND approved_at<@end
                    ORDER BY approved_at, id
                    """, ("start", start), ("end", end)))
                await using (var reader = await cmd.ExecuteReaderAsync(ct))
                {
                    while (await reader.ReadAsync(ct)) adjustments.Add((reader.GetString(0), reader.GetInt64(1), reader.GetString(2)));
                }
                await tx.ReleaseAsync("shift_corrections", ct);
            }
            catch (PostgresException ex) when (ex.SqlState == PostgresErrorCodes.UndefinedTable)
            {
                await tx.RollbackAsync("shift_corrections", ct);
                correctionsReady = false;
            }
            await tx.CommitAsync(ct);
            return new(200, ShiftCloseCalculator.Calculate(payments, cashCountedMinor, adjustments, open, items, correctionsReady));
        }
        catch (LiveDiningAccessException)
        {
            return new(403, Error: "You don't have access to this outlet's close.", ErrorCode: "outlet_access_denied");
        }
        catch (PostgresException ex) when (ex.SqlState is PostgresErrorCodes.UndefinedTable or PostgresErrorCodes.UndefinedColumn)
        {
            return new(503, Error: "Shift close needs a database update.", ErrorCode: "schema_unavailable");
        }
        catch (NpgsqlException)
        {
            return new(503, Error: "Shift close cannot reach the database right now. Try again shortly.", ErrorCode: "database_unavailable");
        }
    }

    private static NpgsqlCommand Sql(NpgsqlConnection c, NpgsqlTransaction tx, Guid tenant, Guid outlet, string sql, params (string Name, object Value)[] extra)
    {
        var cmd = new NpgsqlCommand(sql, c, tx);
        cmd.Parameters.AddWithValue("tenant", tenant);
        cmd.Parameters.AddWithValue("outlet", outlet);
        foreach (var (name, value) in extra)
            cmd.Parameters.AddWithValue(name, value is DateTimeOffset instant ? instant.ToUniversalTime() : value);
        return cmd;
    }
}
