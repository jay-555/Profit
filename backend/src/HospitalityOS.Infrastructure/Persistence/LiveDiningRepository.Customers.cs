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
                await AuthorizeAll(connection,transaction,tenant,outlet,actor,[Permissions.TablesRead,Permissions.DiningCustomerRead],ct);
                if (DiningCustomerRules.NormalizePhone(phone) != phone) throw new LiveDiningAccessException();
            }
            else await Authorize(connection, transaction, tenant, outlet, actor, Permissions.GuestsRead, ct);

            await using var command = Command(connection, transaction, """
                SELECT rc.display_name, count(sc.session_id)::int, max(sc.linked_at)
                FROM public.restaurant_customers rc
                LEFT JOIN public.dining_session_customers sc ON sc.customer_id = rc.id AND sc.tenant_id = rc.tenant_id
                WHERE rc.tenant_id = @tenant AND rc.phone = @phone
                GROUP BY rc.id, rc.display_name
                """, tenant, outlet, actor);
            command.Parameters.AddWithValue("phone", phone);
            DiningCustomerMatch match;
            await using (var reader=await command.ExecuteReaderAsync(ct))
            {
                if (!await reader.ReadAsync(ct)) return null;
                match = new(reader.IsDBNull(0)?null:reader.GetString(0), reader.GetInt32(1),
                    reader.IsDBNull(2)?null:reader.GetFieldValue<DateTimeOffset>(2));
            }
            var (tags, allergy) = await ReadCustomerFlagsAsync(connection, transaction, tenant, phone, ct);
            return match with { Tags = tags, AllergyNote = allergy };
        }
        catch (PostgresException error) when (error.SqlState == PostgresErrorCodes.UndefinedTable)
        {
            throw new LiveDiningUnavailableException();
        }
    }

    /// <summary>
    /// The customer's tags and allergy note for the ticket. Before crm_customer_tags.sql is applied there are none, and the
    /// ticket keeps working. Runs last in a read-only transaction, so a missing table only ends that transaction.
    /// </summary>
    private static async Task<(IReadOnlyList<DiningCustomerTag> Tags, string? AllergyNote)> ReadCustomerFlagsAsync(
        NpgsqlConnection connection, NpgsqlTransaction transaction, Guid tenant, string phone, CancellationToken ct)
    {
        try
        {
            await using var command = new NpgsqlCommand("""
                SELECT rc.allergy_note, t.name, t.kind
                FROM public.restaurant_customers rc
                LEFT JOIN public.customer_tag_links l ON l.tenant_id = rc.tenant_id AND l.customer_id = rc.id
                LEFT JOIN public.customer_tags t ON t.id = l.tag_id AND t.tenant_id = l.tenant_id
                WHERE rc.tenant_id = @tenant AND rc.phone = @phone
                ORDER BY CASE t.kind WHEN 'allergy' THEN 0 WHEN 'vip' THEN 1 ELSE 2 END, lower(t.name)
                """, connection, transaction);
            command.Parameters.AddWithValue("tenant", tenant);
            command.Parameters.AddWithValue("phone", phone);
            string? allergy = null;
            var tags = new List<DiningCustomerTag>();
            await using var reader = await command.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct))
            {
                allergy ??= reader.IsDBNull(0) ? null : reader.GetString(0);
                if (!reader.IsDBNull(1)) tags.Add(new(reader.GetString(1), reader.GetString(2)));
            }
            return (tags, allergy);
        }
        catch (PostgresException error) when (error.SqlState is PostgresErrorCodes.UndefinedTable or PostgresErrorCodes.UndefinedColumn)
        {
            return ([], null);
        }
    }

    /// <summary>The marketing consent, or null before crm_customer_consent.sql is applied (the ticket then hides the box).</summary>
    private static async Task<bool?> ReadConsentAsync(NpgsqlConnection connection, NpgsqlTransaction transaction, Guid tenant, string phone, CancellationToken ct)
    {
        try
        {
            await using var command = new NpgsqlCommand(
                "SELECT marketing_consent FROM public.restaurant_customers WHERE tenant_id = @tenant AND phone = @phone", connection, transaction);
            command.Parameters.AddWithValue("tenant", tenant);
            command.Parameters.AddWithValue("phone", phone);
            return await command.ExecuteScalarAsync(ct) as bool?;
        }
        catch (PostgresException error) when (error.SqlState is PostgresErrorCodes.UndefinedTable or PostgresErrorCodes.UndefinedColumn
                                              or PostgresErrorCodes.InFailedSqlTransaction)
        {
            return null;
        }
    }

    /// <summary>The business details for the bill, or null before customer_gstin.sql is applied (the ticket then hides them).</summary>
    private static async Task<CustomerBusiness?> ReadBusinessAsync(NpgsqlConnection connection, NpgsqlTransaction transaction, Guid tenant, string phone, CancellationToken ct)
    {
        try
        {
            await using var command = new NpgsqlCommand("""
                SELECT to_jsonb(rc)->'gstin' IS NOT NULL, to_jsonb(rc)->>'gstin', to_jsonb(rc)->>'business_name', to_jsonb(rc)->>'business_address'
                FROM public.restaurant_customers rc WHERE rc.tenant_id = @tenant AND rc.phone = @phone
                """, connection, transaction);
            command.Parameters.AddWithValue("tenant", tenant);
            command.Parameters.AddWithValue("phone", phone);
            await using var reader = await command.ExecuteReaderAsync(ct);
            return await reader.ReadAsync(ct) ? CustomerRepository.ReadBusiness(reader, 0) : null;
        }
        catch (PostgresException error) when (error.SqlState == PostgresErrorCodes.InFailedSqlTransaction)
        {
            // An earlier optional read found an older database and ended this read-only transaction.
            return null;
        }
    }

    /// <summary>
    /// Saves the business details on the customer linked to an open visit. Refused once the bill is issued, because the bill
    /// already has its own copy.
    /// </summary>
    public async Task<LiveTableResult> SetSessionCustomerBusinessAsync(Guid tenant, Guid outlet, Guid actor, Guid session, CustomerBusiness business, CancellationToken ct)
    {
        var (clean, problem) = CustomerRules.ValidateBusiness(business.Gstin, business.Name, business.Address);
        if (clean is null) return new(400, problem);
        try
        {
            await using var connection = Connection();
            await connection.OpenAsync(ct);
            await using var transaction = await connection.BeginTransactionAsync(ct);
            await Authorize(connection, transaction, tenant, outlet, actor, Permissions.GuestsManage, ct);
            await LockOutlet(connection, transaction, tenant, outlet, actor, ct);
            if (await LockEditableSessionAsync(connection, transaction, tenant, outlet, actor, session, ct) is { } locked)
                return locked.StatusCode == 409 ? new(409, "The bill is already issued. Void it, add the GST details, then issue it again.") : locked;
            Guid customer;
            await using (var find = Command(connection, transaction, """
                SELECT customer_id FROM public.dining_session_customers
                WHERE session_id = @session AND tenant_id = @tenant AND outlet_id = @outlet
                """, tenant, outlet, actor))
            {
                find.Parameters.AddWithValue("session", session);
                if (await find.ExecuteScalarAsync(ct) is not Guid found) return new(404, "Add a customer to this table first.");
                customer = found;
            }
            if (await CustomerRepository.WriteBusinessAsync(connection, transaction, tenant, customer, clean, null, ct) is { } refused)
                return new(refused.StatusCode, refused.Error);
            await transaction.CommitAsync(ct);
            return new(204);
        }
        catch (PostgresException error) when (error.SqlState is PostgresErrorCodes.UndefinedTable or PostgresErrorCodes.UndefinedColumn)
        {
            throw new LiveDiningUnavailableException();
        }
    }

    public async Task<LiveTableResult> SetSessionCustomerConsentAsync(Guid tenant, Guid outlet, Guid actor, Guid session, bool consent, CancellationToken ct)
    {
        try
        {
            await using var connection = Connection();
            await connection.OpenAsync(ct);
            await using var transaction = await connection.BeginTransactionAsync(ct);
            await Authorize(connection, transaction, tenant, outlet, actor, Permissions.GuestsManage, ct);
            Guid customer;
            await using (var find = Command(connection, transaction, """
                SELECT sc.customer_id FROM public.dining_sessions s
                JOIN public.dining_session_customers sc ON sc.session_id = s.id AND sc.tenant_id = s.tenant_id AND sc.outlet_id = s.outlet_id
                WHERE s.id = @session AND s.tenant_id = @tenant AND s.outlet_id = @outlet AND s.closed_at IS NULL
                """, tenant, outlet, actor))
            {
                find.Parameters.AddWithValue("session", session);
                if (await find.ExecuteScalarAsync(ct) is not Guid found) return new(404, "Add a customer to this table first.");
                customer = found;
            }
            if (await CustomerRepository.WriteConsentAsync(connection, transaction, tenant, customer, actor, consent, "ticket", null, ct) is { } refused)
                return new(refused.StatusCode, refused.Error);
            await transaction.CommitAsync(ct);
            return new(204);
        }
        catch (PostgresException error) when (error.SqlState is PostgresErrorCodes.UndefinedTable or PostgresErrorCodes.UndefinedColumn)
        {
            throw new LiveDiningUnavailableException();
        }
    }

    public Task<SessionCustomerResult> ReadSessionCustomerAsync(Guid tenant,Guid outlet,Guid actor,Guid session,CancellationToken ct)
        => ReadSessionCustomerCoreAsync(tenant,outlet,actor,session,false,ct);

    public Task<SessionCustomerResult> ReadScopedSessionCustomerAsync(Guid tenant,Guid outlet,Guid actor,Guid session,CancellationToken ct)
    {
        if(!Permissions.All.Contains(Permissions.DiningCustomerRead))throw new LiveDiningAccessException();
        return ReadSessionCustomerCoreAsync(tenant,outlet,actor,session,true,ct);
    }

    private async Task<SessionCustomerResult> ReadSessionCustomerCoreAsync(Guid tenant,Guid outlet,Guid actor,Guid session,bool scoped,CancellationToken ct)
    {
        try
        {
            await using var connection=Connection();await connection.OpenAsync(ct);
            await using var transaction=await connection.BeginTransactionAsync(ct);
            await AuthorizeAll(connection,transaction,tenant,outlet,actor,[Permissions.TablesRead,scoped?Permissions.DiningCustomerRead:Permissions.GuestsRead],ct);
            await using var command=Command(connection,transaction,"""
                SELECT rc.phone,rc.display_name FROM public.dining_sessions s
                LEFT JOIN public.dining_session_customers sc ON sc.session_id=s.id AND sc.tenant_id=s.tenant_id AND sc.outlet_id=s.outlet_id
                LEFT JOIN public.restaurant_customers rc ON rc.id=sc.customer_id AND rc.tenant_id=s.tenant_id
                WHERE s.id=@session AND s.tenant_id=@tenant AND s.outlet_id=@outlet AND s.closed_at IS NULL
                """,tenant,outlet,actor);
            command.Parameters.AddWithValue("session",session);
            await using var reader=await command.ExecuteReaderAsync(ct);
            if(!await reader.ReadAsync(ct))return new(false,null);
            if(reader.IsDBNull(0))return new(true,null);
            var customer=new DiningCustomerInput(reader.GetString(0),reader.IsDBNull(1)?null:reader.GetString(1));
            await reader.DisposeAsync();
            var (tags,allergy)=await ReadCustomerFlagsAsync(connection,transaction,tenant,customer.Phone!,ct);
            var consent=await ReadConsentAsync(connection,transaction,tenant,customer.Phone!,ct);
            var business=await ReadBusinessAsync(connection,transaction,tenant,customer.Phone!,ct);
            return new(true,customer,tags,allergy,consent,business);
        }
        catch(PostgresException e) when(e.SqlState==PostgresErrorCodes.UndefinedTable){throw new LiveDiningUnavailableException();}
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
            if (await LockEditableSessionAsync(connection, transaction, tenant, outlet, actor, session, ct) is { } refused) return refused;

            // Under the outlet and session locks: an identical retry only fills a missing name; a new phone replaces the
            // customer. The database logs the link or change (dining_session_customer_events) in the same transaction.
            var customerId = await UpsertCustomerAsync(connection, transaction, tenant, outlet, actor, normalized, ct);
            await using var link = Command(connection, transaction, """
                INSERT INTO public.dining_session_customers(session_id, outlet_id, tenant_id, customer_id, linked_by)
                VALUES (@session, @outlet, @tenant, @customer, @actor)
                ON CONFLICT (session_id) DO UPDATE
                SET customer_id = EXCLUDED.customer_id, linked_by = EXCLUDED.linked_by, linked_at = now()
                WHERE dining_session_customers.customer_id <> EXCLUDED.customer_id
                """, tenant, outlet, actor);
            link.Parameters.AddWithValue("session", session);
            link.Parameters.AddWithValue("customer", customerId);
            await link.ExecuteNonQueryAsync(ct);
            await transaction.CommitAsync(ct);
            return new(204);
        }
        catch (PostgresException error) when (error.SqlState == PostgresErrorCodes.UndefinedTable)
        {
            throw new LiveDiningUnavailableException();
        }
    }

    public async Task<LiveTableResult> DetachCustomerAsync(Guid tenant, Guid outlet, Guid actor, Guid session, CancellationToken ct)
    {
        try
        {
            await using var connection = Connection();
            await connection.OpenAsync(ct);
            await using var transaction = await connection.BeginTransactionAsync(ct);
            await Authorize(connection, transaction, tenant, outlet, actor, Permissions.GuestsManage, ct);
            await LockOutlet(connection, transaction, tenant, outlet, actor, ct);
            if (await LockEditableSessionAsync(connection, transaction, tenant, outlet, actor, session, ct) is { } refused) return refused;

            // A deleted row carries no actor, so the removal is logged here, in the same transaction.
            await using var remove = Command(connection, transaction, """
                WITH removed AS (
                    DELETE FROM public.dining_session_customers
                    WHERE session_id = @session AND tenant_id = @tenant AND outlet_id = @outlet
                    RETURNING customer_id
                )
                INSERT INTO public.dining_session_customer_events(tenant_id, outlet_id, session_id, customer_id, action, actor)
                SELECT @tenant, @outlet, @session, customer_id, 'removed', @actor FROM removed
                """, tenant, outlet, actor);
            remove.Parameters.AddWithValue("session", session);
            await remove.ExecuteNonQueryAsync(ct);
            await transaction.CommitAsync(ct);
            return new(204);
        }
        catch (PostgresException error) when (error.SqlState == PostgresErrorCodes.UndefinedTable)
        {
            throw new LiveDiningUnavailableException();
        }
    }

    /// <summary>
    /// Locks an open session whose customer may still change. Returns the refusal when it is closed, missing or already billed:
    /// the bill keeps a copy of the customer, so changing it afterwards would make the two disagree.
    /// </summary>
    private static async Task<LiveTableResult?> LockEditableSessionAsync(NpgsqlConnection connection, NpgsqlTransaction transaction,
        Guid tenant, Guid outlet, Guid actor, Guid session, CancellationToken ct)
    {
        await using var active = Command(connection, transaction, """
            SELECT to_regclass('public.restaurant_bills') IS NOT NULL FROM public.dining_sessions
            WHERE id = @session AND tenant_id = @tenant AND outlet_id = @outlet AND closed_at IS NULL
            FOR UPDATE
            """, tenant, outlet, actor);
        active.Parameters.AddWithValue("session", session);
        if (await active.ExecuteScalarAsync(ct) is not bool billing) return new(404, "Active visit not found.");
        if (!billing) return null;
        await using var billed = Command(connection, transaction, """
            SELECT EXISTS (
                SELECT 1 FROM public.restaurant_bills b
                WHERE b.tenant_id = @tenant AND b.outlet_id = @outlet
                  AND b.superseded_at IS NULL
                  AND (b.session_id = @session OR b.order_id IN (
                        SELECT o.id FROM public.restaurant_orders o
                        WHERE o.session_id = @session AND o.tenant_id = @tenant AND o.outlet_id = @outlet)))
            """, tenant, outlet, actor);
        billed.Parameters.AddWithValue("session", session);
        return await billed.ExecuteScalarAsync(ct) is true
            ? new(409, "The bill is already issued, so the customer can no longer change.")
            : null;
    }

    /// <summary>Finds the customer by phone or adds them. A name fills a customer saved without one; it never overwrites.</summary>
    private static async Task<Guid> UpsertCustomerAsync(NpgsqlConnection connection, NpgsqlTransaction transaction,
        Guid tenant, Guid outlet, Guid actor, DiningCustomerInput customer, CancellationToken ct)
    {
        await using var command = Command(connection, transaction, """
            INSERT INTO public.restaurant_customers(tenant_id, phone, display_name)
            VALUES (@tenant, @phone, @name)
            ON CONFLICT (tenant_id, phone) DO UPDATE
            SET display_name = COALESCE(restaurant_customers.display_name, EXCLUDED.display_name)
            RETURNING id
            """, tenant, outlet, actor);
        command.Parameters.AddWithValue("phone", customer.Phone!);
        command.Parameters.AddWithValue("name", NpgsqlTypes.NpgsqlDbType.Text, (object?)customer.Name ?? DBNull.Value);
        return (Guid)(await command.ExecuteScalarAsync(ct))!;
    }

    /// <summary>Used when a table or takeaway opens: the new session has no customer yet.</summary>
    private static async Task<bool> LinkCustomerAsync(NpgsqlConnection connection, NpgsqlTransaction transaction,
        Guid tenant, Guid outlet, Guid actor, Guid session, DiningCustomerInput customer, CancellationToken ct)
    {
        var customerId = await UpsertCustomerAsync(connection, transaction, tenant, outlet, actor, customer, ct);
        await using var command = Command(connection, transaction, """
            INSERT INTO public.dining_session_customers(session_id, outlet_id, tenant_id, customer_id, linked_by)
            VALUES (@session, @outlet, @tenant, @customer, @actor)
            ON CONFLICT (session_id) DO UPDATE SET customer_id = EXCLUDED.customer_id
            WHERE dining_session_customers.customer_id = EXCLUDED.customer_id
            """, tenant, outlet, actor);
        command.Parameters.AddWithValue("session", session);
        command.Parameters.AddWithValue("customer", customerId);
        return await command.ExecuteNonQueryAsync(ct) == 1;
    }

    public async Task<string> ReadCustomerCaptureAsync(Guid tenant, Guid outlet, Guid actor, CancellationToken ct)
    {
        await using var connection = Connection();
        await connection.OpenAsync(ct);
        await using var transaction = await connection.BeginTransactionAsync(ct);
        try { await Authorize(connection, transaction, tenant, outlet, actor, Permissions.TablesRead, ct); }
        // Setup shows and changes this rule too.
        catch (LiveDiningAccessException) { await Authorize(connection, transaction, tenant, outlet, actor, Permissions.TenantManage, ct); }
        return await CustomerCaptureAsync(connection, transaction, tenant, outlet, ct);
    }

    public async Task<LiveTableResult> SaveCustomerCaptureAsync(Guid tenant, Guid outlet, Guid actor, string mode, CancellationToken ct)
    {
        if (!CustomerCapture.IsValid(mode)) return new(400, "Choose off, optional or required before bill.");
        try
        {
            await using var connection = Connection();
            await connection.OpenAsync(ct);
            await using var transaction = await connection.BeginNamedTransactionAsync(ct);
            await Authorize(connection, transaction, tenant, outlet, actor, Permissions.TenantManage, ct);
            await using var command = Command(connection, transaction,
                "UPDATE public.outlets SET customer_capture = @mode WHERE id = @outlet AND tenant_id = @tenant", tenant, outlet, actor);
            command.Parameters.AddWithValue("mode", mode);
            if (await command.ExecuteNonQueryAsync(ct) != 1) return new(404, "Outlet not found.");
            await transaction.CommitAsync(ct);
            return new(204);
        }
        catch (PostgresException error) when (error.SqlState is PostgresErrorCodes.UndefinedColumn or PostgresErrorCodes.UndefinedTable)
        {
            throw new LiveDiningUnavailableException();
        }
    }

    /// <summary>
    /// The outlet's customer rule. Read through to_jsonb so a database without crm_customer_entry.sql answers "optional"
    /// (the behaviour before the setting existed) instead of failing the bill.
    /// </summary>
    internal static async Task<string> CustomerCaptureAsync(NpgsqlConnection connection, NpgsqlTransaction transaction,
        Guid tenant, Guid outlet, CancellationToken ct)
    {
        await using var command = new NpgsqlCommand(
            "SELECT to_jsonb(o)->>'customer_capture' FROM public.outlets o WHERE o.id = @outlet AND o.tenant_id = @tenant",
            connection, transaction);
        command.Parameters.AddWithValue("tenant", tenant);
        command.Parameters.AddWithValue("outlet", outlet);
        return await command.ExecuteScalarAsync(ct) is string mode && CustomerCapture.IsValid(mode) ? mode : CustomerCapture.Optional;
    }

    /// <summary>True when this outlet requires a customer before the bill and the session has none.</summary>
    internal static async Task<bool> CustomerRequiredAsync(NpgsqlConnection connection, NpgsqlTransaction transaction,
        Guid tenant, Guid outlet, Guid session, CancellationToken ct)
    {
        if (await CustomerCaptureAsync(connection, transaction, tenant, outlet, ct) != CustomerCapture.RequiredBeforeBill) return false;
        await using var command = new NpgsqlCommand("""
            SELECT NOT EXISTS (SELECT 1 FROM public.dining_session_customers
                               WHERE session_id = @session AND tenant_id = @tenant AND outlet_id = @outlet)
            """, connection, transaction);
        command.Parameters.AddWithValue("tenant", tenant);
        command.Parameters.AddWithValue("outlet", outlet);
        command.Parameters.AddWithValue("session", session);
        return await command.ExecuteScalarAsync(ct) is true;
    }
}
