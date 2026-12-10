using HospitalityOS.Domain.Constants;
using HospitalityOS.Application.Abstractions.Tenancy;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed partial class LiveDiningRepository
{
    public Task<DiningCustomerMatch?> FindCustomerAsync(Guid tenant, Guid outlet, Guid actor, string phone, CancellationToken ct)
        => FindCustomerCoreAsync(tenant,outlet,actor,phone,false,ct);

    public Task<DiningCustomerMatch?> FindScopedCustomerAsync(Guid tenant, Guid outlet, Guid actor, string phone, CancellationToken ct)
    {
        if (!Permissions.All.Contains(Permissions.DiningCustomerRead)) throw new LiveDiningAccessException();
        return FindCustomerCoreAsync(tenant,outlet,actor,phone,true,ct);
    }

    private async Task<DiningCustomerMatch?> FindCustomerCoreAsync(Guid tenant, Guid outlet, Guid actor, string phone, bool scoped, CancellationToken ct)
    {
        try
        {
            await using var connection = Connection();
            await connection.OpenAsync(ct);
            await using var transaction = await connection.BeginTransactionAsync(ct);
            if (scoped)
            {
                await Authorize(connection,transaction,tenant,outlet,actor,Permissions.TablesRead,ct);
                await Authorize(connection,transaction,tenant,outlet,actor,Permissions.DiningCustomerRead,ct);
                if (DiningCustomerRules.NormalizePhone(phone) != phone) throw new LiveDiningAccessException();
            }
            else await Authorize(connection, transaction, tenant, outlet, actor, Permissions.GuestsRead, ct);

            await using var command = Command(connection, transaction,
                "SELECT display_name FROM public.restaurant_customers WHERE tenant_id = @tenant AND phone = @phone",
                tenant, outlet, actor);
            command.Parameters.AddWithValue("phone", phone);
            await using var reader=await command.ExecuteReaderAsync(ct);
            return await reader.ReadAsync(ct) ? new(reader.IsDBNull(0)?null:reader.GetString(0)) : null;
        }
        catch (PostgresException error) when (error.SqlState == PostgresErrorCodes.UndefinedTable)
        {
            throw new LiveDiningUnavailableException();
        }
    }

    public async Task<LiveTableResult> AttachCustomerAsync(Guid tenant, Guid outlet, Guid actor, Guid session, DiningCustomerInput customer, CancellationToken ct)
    {
        if (DiningCustomerRules.Normalize(customer) is not { } normalized)
            return new(400, "Enter a valid customer phone number and optional name.");

        try
        {
            await using var connection = Connection();
            await connection.OpenAsync(ct);
            await using var transaction = await connection.BeginTransactionAsync(ct);
            await Authorize(connection, transaction, tenant, outlet, actor, Permissions.GuestsManage, ct);
            await LockOutlet(connection, transaction, tenant, outlet, actor, ct);
            await using var active = Command(connection, transaction, """
                SELECT 1 FROM public.dining_sessions
                WHERE id = @session AND tenant_id = @tenant AND outlet_id = @outlet AND closed_at IS NULL
                FOR UPDATE
                """, tenant, outlet, actor);
            active.Parameters.AddWithValue("session", session);
            if (await active.ExecuteScalarAsync(ct) is null) return new(404, "Active session not found.");

            var linked = await LinkCustomerAsync(connection, transaction, tenant, outlet, actor, session, normalized, ct);
            if (!linked) return new(409, "This session already has a customer.");
            await transaction.CommitAsync(ct);
            return new(204);
        }
        catch (PostgresException error) when (error.SqlState == PostgresErrorCodes.UndefinedTable)
        {
            throw new LiveDiningUnavailableException();
        }
    }

    private static async Task<bool> LinkCustomerAsync(NpgsqlConnection connection, NpgsqlTransaction transaction,
        Guid tenant, Guid outlet, Guid actor, Guid session, DiningCustomerInput customer, CancellationToken ct)
    {
        await using var command = Command(connection, transaction, """
            WITH customer AS (
                INSERT INTO public.restaurant_customers(tenant_id, phone, display_name)
                VALUES (@tenant, @phone, @name)
                ON CONFLICT (tenant_id, phone) DO UPDATE SET phone = EXCLUDED.phone
                RETURNING id
            )
            INSERT INTO public.dining_session_customers(session_id, outlet_id, tenant_id, customer_id, linked_by)
            SELECT @session, @outlet, @tenant, id, @actor FROM customer
            ON CONFLICT (session_id) DO UPDATE SET customer_id = EXCLUDED.customer_id
            WHERE dining_session_customers.customer_id = EXCLUDED.customer_id
            """, tenant, outlet, actor);
        command.Parameters.AddWithValue("session", session);
        command.Parameters.AddWithValue("phone", customer.Phone!);
        command.Parameters.AddWithValue("name", NpgsqlTypes.NpgsqlDbType.Text, (object?)customer.Name ?? DBNull.Value);
        return await command.ExecuteNonQueryAsync(ct) == 1;
    }
}
