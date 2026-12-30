using System.Security.Cryptography;
using System.Text;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Domain.Constants;
using Microsoft.Extensions.Configuration;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed class FinancialCorrectionRepository(IConfiguration configuration) : IFinancialCorrectionRepository
{
    private const string Columns = "id,bill_id,kind,status,reason,amount_minor,order_item_id,payment_id,requested_by,approved_by,operation_id";

    public Task<CorrectionResult> ListAsync(Guid tenant, Guid outlet, Guid actor, Guid billId, CancellationToken ct)
        => Run(tenant, outlet, actor, Permissions.BillingRead, async (c, tx) =>
        {
            await using var cmd = Sql(c, tx, tenant, outlet, "SELECT " + Columns + " FROM public.restaurant_financial_corrections WHERE tenant_id=@tenant AND outlet_id=@outlet AND bill_id=@bill ORDER BY created_at,id",
                ("bill", billId));
            var rows = new List<CorrectionRecord>();
            await using var reader = await cmd.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct)) rows.Add(Read(reader));
            return new CorrectionResult(200, Records: rows);
        }, ct);

    public Task<CorrectionResult> RequestAsync(Guid tenant, Guid outlet, Guid actor, Guid billId, string kind, string reason, long amountMinor, Guid? orderItemId, Guid? paymentId, Guid operationId, CancellationToken ct)
        => Run(tenant, outlet, actor, Permissions.BillingCheckout, async (c, tx) =>
        {
            var error = CorrectionPolicy.Validate(kind, reason, amountMinor, orderItemId, paymentId);
            if (error is not null || operationId == Guid.Empty) return new CorrectionResult(400, Error: error ?? "invalid_operation");
            var normalized = reason.Trim();
            var hash = Hash(kind, normalized, amountMinor, orderItemId, paymentId, billId);
            await using (var existing = Sql(c, tx, tenant, outlet, "SELECT " + Columns + ",request_hash FROM public.restaurant_financial_corrections WHERE tenant_id=@tenant AND outlet_id=@outlet AND operation_id=@op",
                ("op", operationId)))
            await using (var reader = await existing.ExecuteReaderAsync(ct))
            {
                if (await reader.ReadAsync(ct))
                    return reader.GetString(11) == hash
                        ? new CorrectionResult(200, Read(reader))
                        : new CorrectionResult(409, Error: "operation_conflict");
            }
            await using (var bill = Sql(c, tx, tenant, outlet, "SELECT id FROM public.restaurant_bills WHERE id=@bill AND tenant_id=@tenant AND outlet_id=@outlet FOR SHARE", ("bill", billId)))
                if (await bill.ExecuteScalarAsync(ct) is null) return new CorrectionResult(404, Error: "bill_not_found");
            long source;
            long used;
            if (kind == "refund")
            {
                // Take the lock in a separate statement so Read Committed sees any prior reservation.
                await using var guard = Sql(c, tx, tenant, outlet, """
                    SELECT id FROM public.restaurant_bill_payments
                    WHERE id=@payment AND bill_id=@bill AND tenant_id=@tenant AND outlet_id=@outlet
                    AND method<>'due' FOR UPDATE
                    """, ("payment", paymentId!.Value), ("bill", billId));
                if (await guard.ExecuteScalarAsync(ct) is null) return new CorrectionResult(404, Error: "payment_not_found");
                await using var payment = Sql(c, tx, tenant, outlet, """
                    SELECT p.amount_minor, COALESCE((SELECT sum(amount_minor) FROM public.restaurant_financial_corrections x
                      WHERE x.payment_id=p.id AND x.tenant_id=p.tenant_id AND x.outlet_id=p.outlet_id AND x.kind='refund'),0)::bigint
                    FROM public.restaurant_bill_payments p
                    WHERE p.id=@payment AND p.bill_id=@bill AND p.tenant_id=@tenant AND p.outlet_id=@outlet
                    FOR SHARE OF p
                    """, ("payment", paymentId!.Value), ("bill", billId));
                await using var reader = await payment.ExecuteReaderAsync(ct);
                if (!await reader.ReadAsync(ct)) return new CorrectionResult(404, Error: "payment_not_found");
                source = reader.GetInt64(0);
                used = reader.GetInt64(1);
            }
            else
            {
                await using var line = Sql(c, tx, tenant, outlet, """
                    SELECT l.total_minor, COALESCE((SELECT sum(amount_minor) FROM public.restaurant_financial_corrections x
                      WHERE x.bill_id=l.bill_id AND x.order_item_id=l.order_item_id AND x.tenant_id=l.tenant_id AND x.outlet_id=l.outlet_id AND x.kind IN ('void','comp')),0)::bigint
                    FROM public.restaurant_bill_lines l
                    WHERE l.bill_id=@bill AND l.order_item_id=@item AND l.tenant_id=@tenant AND l.outlet_id=@outlet
                    """, ("bill", billId), ("item", orderItemId!.Value));
                await using var reader = await line.ExecuteReaderAsync(ct);
                if (!await reader.ReadAsync(ct)) return new CorrectionResult(404, Error: "item_not_found");
                source = reader.GetInt64(0);
                used = reader.GetInt64(1);
                await reader.CloseAsync();
                if (await ReturnedAsync(c, tx, tenant, outlet, """
                    EXISTS(SELECT FROM public.restaurant_sales_return_lines x JOIN public.restaurant_bill_lines l ON l.id=x.bill_line_id
                      WHERE l.bill_id=@bill AND l.order_item_id=@item AND l.tenant_id=@tenant AND l.outlet_id=@outlet)
                    """, ct, ("bill", billId), ("item", orderItemId!.Value)))
                    return new CorrectionResult(409, Error: "item_returned");
            }
            if (!CorrectionPolicy.WithinSource(source, used, amountMinor)) return new CorrectionResult(409, Error: "amount_exceeds_source");
            var id = Guid.NewGuid();
            await using var insert = Sql(c, tx, tenant, outlet,
                "INSERT INTO public.restaurant_financial_corrections (id,tenant_id,outlet_id,bill_id,kind,status,reason,amount_minor,order_item_id,payment_id,requested_by,operation_id,request_hash) VALUES (@id,@tenant,@outlet,@bill,@kind,'pending',@reason,@amount,@item,@payment,@actor,@op,@hash) RETURNING " + Columns,
                ("id", id), ("bill", billId), ("kind", kind), ("reason", normalized), ("amount", amountMinor),
                ("item", (object?)orderItemId ?? DBNull.Value), ("payment", (object?)paymentId ?? DBNull.Value),
                ("op", operationId), ("hash", hash), ("actor", actor));
            await using var created = await insert.ExecuteReaderAsync(ct);
            await created.ReadAsync(ct);
            return new CorrectionResult(201, Read(created));
        }, ct);

    public Task<CorrectionResult> ApproveAsync(Guid tenant, Guid outlet, Guid actor, Guid correctionId, CancellationToken ct)
        => Run(tenant, outlet, actor, Permissions.BillingCheckout, async (c, tx) =>
        {
            await LiveDiningRepository.Authorize(c, tx, tenant, outlet, actor, Permissions.OrdersCancel, ct);
            await using var cmd = Sql(c, tx, tenant, outlet, "SELECT " + Columns + " FROM public.restaurant_financial_corrections WHERE id=@id AND tenant_id=@tenant AND outlet_id=@outlet FOR UPDATE",
                ("id", correctionId));
            await using var reader = await cmd.ExecuteReaderAsync(ct);
            if (!await reader.ReadAsync(ct)) return new CorrectionResult(404, Error: "correction_not_found");
            var current = Read(reader);
            await reader.CloseAsync();
            if (current.Status == "approved") return new CorrectionResult(200, current);
            if (!CorrectionPolicy.CanApprove(current.RequestedBy, actor, true)) return new CorrectionResult(403, Error: "self_approval");
            await using var update = Sql(c, tx, tenant, outlet,
                "UPDATE public.restaurant_financial_corrections SET status='approved', approved_by=@actor, approved_at=now() WHERE id=@id AND tenant_id=@tenant AND outlet_id=@outlet AND status='pending' RETURNING " + Columns,
                ("id", correctionId), ("actor", actor));
            CorrectionRecord record;
            await using (var approved = await update.ExecuteReaderAsync(ct))
            {
                if (!await approved.ReadAsync(ct)) return new CorrectionResult(409, Error: "concurrent_change");
                record = Read(approved);
            }
            await LoyaltyLedger.CorrectAsync(tx, new(tenant, outlet, actor), record.BillId, ct);
            return new CorrectionResult(200, record);
        }, ct);

    private async Task<CorrectionResult> Run(Guid tenant, Guid outlet, Guid actor, string permission, Func<NpgsqlConnection, NpgsqlTransaction, Task<CorrectionResult>> work, CancellationToken ct)
    {
        try
        {
            var connectionString = configuration.GetConnectionString("DefaultConnection");
            if (string.IsNullOrWhiteSpace(connectionString)) return new(503, Error: "Billing schema unavailable.");
            await using var c = new NpgsqlConnection(connectionString);
            await c.OpenAsync(ct);
            await using var tx = await c.BeginTransactionAsync(ct);
            await LiveDiningRepository.Authorize(c, tx, tenant, outlet, actor, permission, ct);
            var result = await work(c, tx);
            if (result.StatusCode is 200 or 201) await tx.CommitAsync(ct);
            return result;
        }
        catch (LiveDiningAccessException) { return new(403, Error: "You do not have permission for this correction."); }
        catch (PostgresException ex) when (ex.SqlState == PostgresErrorCodes.UndefinedTable) { return new(503, Error: "Billing schema unavailable."); }
        catch (NpgsqlException) { return new(503, Error: "Billing schema unavailable."); }
    }

    /// <summary>Asks a question about sales returns. False on a database without sales_returns.sql.</summary>
    internal static async Task<bool> ReturnedAsync(NpgsqlConnection c, NpgsqlTransaction tx, Guid tenant, Guid outlet, string question, CancellationToken ct, params (string Name, object Value)[] extra)
    {
        await using (var ready = Sql(c, tx, tenant, outlet, "SELECT to_regclass('public.restaurant_sales_return_refunds') IS NOT NULL"))
            if (await ready.ExecuteScalarAsync(ct) is not true) return false;
        await using var cmd = Sql(c, tx, tenant, outlet, "SELECT " + question, extra);
        return await cmd.ExecuteScalarAsync(ct) is true;
    }

    private static NpgsqlCommand Sql(NpgsqlConnection c, NpgsqlTransaction tx, Guid tenant, Guid outlet, string sql, params (string Name, object Value)[] extra)
    {
        var cmd = new NpgsqlCommand(sql, c, tx);
        cmd.Parameters.AddWithValue("tenant", tenant);
        cmd.Parameters.AddWithValue("outlet", outlet);
        foreach (var (name, value) in extra) cmd.Parameters.AddWithValue(name, value);
        return cmd;
    }

    private static CorrectionRecord Read(NpgsqlDataReader reader) => new(
        reader.GetGuid(0), reader.GetGuid(1), reader.GetString(2), reader.GetString(3), reader.GetString(4), reader.GetInt64(5),
        reader.IsDBNull(6) ? null : reader.GetGuid(6), reader.IsDBNull(7) ? null : reader.GetGuid(7),
        reader.GetGuid(8), reader.IsDBNull(9) ? null : reader.GetGuid(9), reader.GetGuid(10));

    private static string Hash(string kind, string reason, long amount, Guid? item, Guid? payment, Guid bill)
    {
        var text = string.Join('\n', kind, reason, amount, item?.ToString() ?? "", payment?.ToString() ?? "", bill);
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(text))).ToLowerInvariant();
    }
}
