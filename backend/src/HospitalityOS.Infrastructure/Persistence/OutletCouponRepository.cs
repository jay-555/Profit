using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using Microsoft.Extensions.Configuration;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

/// <summary>Every statement is scoped to the tenant as well as the outlet.</summary>
public sealed class OutletCouponRepository(IConfiguration configuration) : IOutletCouponRepository
{
    private readonly string connectionString = configuration.GetConnectionString("DefaultConnection")
        ?? throw new InvalidOperationException("ConnectionStrings:DefaultConnection must be configured.");

    public async Task<OutletCouponList> ListAsync(Guid tenantId, Guid outletId, CancellationToken ct)
    {
        try
        {
            await using var connection = await OpenAsync(ct);
            await using var command = Command(connection, """
                SELECT id, code, kind, value, min_subtotal_minor, active, created_at
                  FROM public.restaurant_coupons
                 WHERE tenant_id = @tenant AND outlet_id = @outlet
                 ORDER BY active DESC, created_at DESC, code
                """, tenantId, outletId);
            var coupons = new List<OutletCoupon>();
            await using var reader = await command.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct)) coupons.Add(Read(reader));
            return new OutletCouponList(true, coupons);
        }
        catch (PostgresException e) when (e.SqlState == PostgresErrorCodes.UndefinedTable)
        {
            return new OutletCouponList(false, []);
        }
    }

    public async Task<CouponWriteResult> CreateAsync(Guid tenantId, Guid outletId, CreateOutletCoupon coupon, CancellationToken ct)
    {
        var code = CouponCodes.Normalize(coupon.Code);
        if (code is null || coupon.Kind is not ("fixed" or "percentage") || coupon.Value <= 0
            || coupon.MinSubtotalMinor < 0
            || (coupon.Kind == "percentage" && coupon.Value > 10000)
            || (coupon.Kind == "fixed" && coupon.Value > 100_000_000_000))
            return new(CouponWriteOutcome.Invalid);
        try
        {
            await using var connection = await OpenAsync(ct);
            await using var transaction = await connection.BeginNamedTransactionAsync(ct);
            await using var command = Command(connection, """
                INSERT INTO public.restaurant_coupons (tenant_id, outlet_id, code, kind, value, min_subtotal_minor, active)
                SELECT @tenant, o.id, @code, @kind, @value, @min, true
                  FROM public.outlets o
                 WHERE o.id = @outlet AND o.tenant_id = @tenant
                RETURNING id, code, kind, value, min_subtotal_minor, active, created_at
                """, tenantId, outletId);
            command.Parameters.AddWithValue("code", code);
            command.Parameters.AddWithValue("kind", coupon.Kind);
            command.Parameters.AddWithValue("value", coupon.Value);
            command.Parameters.AddWithValue("min", coupon.MinSubtotalMinor);
            await using var reader = await command.ExecuteReaderAsync(ct);
            if (!await reader.ReadAsync(ct)) return new(CouponWriteOutcome.NotFound);
            var saved = Read(reader);
            await reader.DisposeAsync();
            await transaction.CommitAsync(ct);
            return new(CouponWriteOutcome.Saved, saved);
        }
        catch (PostgresException e) when (e.SqlState == PostgresErrorCodes.UndefinedTable)
        {
            return new(CouponWriteOutcome.NotSetUp);
        }
        catch (PostgresException e) when (e.SqlState == PostgresErrorCodes.UniqueViolation)
        {
            return new(CouponWriteOutcome.Duplicate);
        }
    }

    public async Task<CouponWriteResult> DisableAsync(Guid tenantId, Guid outletId, Guid couponId, CancellationToken ct)
    {
        if (couponId == Guid.Empty) return new(CouponWriteOutcome.Invalid);
        try
        {
            await using var connection = await OpenAsync(ct);
            await using var transaction = await connection.BeginNamedTransactionAsync(ct);
            await using var command = Command(connection, """
                UPDATE public.restaurant_coupons
                   SET active = false
                 WHERE id = @id AND tenant_id = @tenant AND outlet_id = @outlet
                RETURNING id, code, kind, value, min_subtotal_minor, active, created_at
                """, tenantId, outletId);
            command.Parameters.AddWithValue("id", couponId);
            await using var reader = await command.ExecuteReaderAsync(ct);
            if (!await reader.ReadAsync(ct)) return new(CouponWriteOutcome.NotFound);
            var saved = Read(reader);
            await reader.DisposeAsync();
            await transaction.CommitAsync(ct);
            return new(CouponWriteOutcome.Saved, saved);
        }
        catch (PostgresException e) when (e.SqlState == PostgresErrorCodes.UndefinedTable)
        {
            return new(CouponWriteOutcome.NotSetUp);
        }
    }

    private static OutletCoupon Read(NpgsqlDataReader reader) =>
        new(reader.GetGuid(0), reader.GetString(1), reader.GetString(2), reader.GetInt64(3),
            reader.GetInt64(4), reader.GetBoolean(5), reader.GetFieldValue<DateTimeOffset>(6));

    private async Task<NpgsqlConnection> OpenAsync(CancellationToken ct)
    {
        var connection = new NpgsqlConnection(connectionString);
        await connection.OpenAsync(ct);
        return connection;
    }

    private static NpgsqlCommand Command(NpgsqlConnection connection, string sql, Guid tenantId, Guid outletId)
    {
        var command = new NpgsqlCommand(sql, connection);
        command.Parameters.AddWithValue("tenant", tenantId);
        command.Parameters.AddWithValue("outlet", outletId);
        return command;
    }
}
