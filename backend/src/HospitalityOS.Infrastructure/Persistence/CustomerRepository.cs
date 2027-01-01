using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using Microsoft.Extensions.Configuration;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

/// <summary>The Customers page: list, profile, bills and profile edits. Customers belong to the restaurant, not one outlet.</summary>
public sealed class CustomerRepository(IConfiguration configuration) : ICustomerRepository
{
    private NpgsqlConnection Connection() => new(configuration.GetConnectionString("DefaultConnection")
        ?? throw new InvalidOperationException("Missing database connection"));

    private async Task<CustomerResult<T>> RunAsync<T>(Guid tenant, Guid outlet, Guid actor, string permission, bool write,
        Func<NpgsqlConnection, NpgsqlTransaction, Task<CustomerResult<T>>> work, CancellationToken ct)
    {
        try
        {
            await using var connection = Connection();
            await connection.OpenAsync(ct);
            await using var transaction = await (write ? connection.BeginNamedTransactionAsync(ct) : connection.BeginTransactionAsync(ct).AsTask());
            await LiveDiningRepository.Authorize(connection, transaction, tenant, outlet, actor, permission, ct);
            var result = await work(connection, transaction);
            if (write && result.StatusCode is >= 200 and < 300) await transaction.CommitAsync(ct);
            return result;
        }
        catch (PostgresException error) when (error.SqlState is PostgresErrorCodes.UndefinedTable or PostgresErrorCodes.UndefinedColumn)
        {
            throw new LiveDiningUnavailableException();
        }
    }

    private static NpgsqlCommand Command(NpgsqlConnection c, NpgsqlTransaction tx, string sql, Guid tenant)
    {
        var cmd = new NpgsqlCommand(sql, c, tx);
        cmd.Parameters.AddWithValue("tenant", tenant);
        return cmd;
    }

    /// <summary>Reads the three tag arrays a query returns from <paramref name="first"/> on.</summary>
    internal static IReadOnlyList<CustomerTag> ReadTags(NpgsqlDataReader rd, int first)
    {
        if (rd.IsDBNull(first)) return [];
        var ids = rd.GetFieldValue<Guid[]>(first);
        var names = rd.GetFieldValue<string[]>(first + 1);
        var kinds = rd.GetFieldValue<string[]>(first + 2);
        return ids.Select((id, i) => new CustomerTag(id, names[i], kinds[i])).ToArray();
    }

    /// <summary>
    /// Reads "columns exist", GSTIN, name and address from <paramref name="first"/> on. Queries select them through to_jsonb, so a
    /// database without customer_gstin.sql answers null instead of failing.
    /// </summary>
    internal static CustomerBusiness? ReadBusiness(NpgsqlDataReader rd, int first)
    {
        string? Text(int column) => rd.IsDBNull(column) ? null : rd.GetString(column);
        return rd.GetBoolean(first) ? new(Text(first + 1), Text(first + 2), Text(first + 3)) : null;
    }

    public Task<CustomerResult<CustomerPage>> ListAsync(Guid tenant, Guid outlet, Guid actor, string? query, Guid? tag, int offset, int limit, CancellationToken ct)
    {
        var parsed = CustomerRules.ParseQuery(query);
        if (offset is < 0 or > 100000 || limit is < 1 or > 100 || parsed is null)
            return Task.FromResult(new CustomerResult<CustomerPage>(400, Error: "Search by at least 3 digits of the mobile number, or by name."));
        var (digits, name) = parsed.Value;
        return RunAsync<CustomerPage>(tenant, outlet, actor, Permissions.CustomersRead, false, async (c, tx) =>
        {
            await using var cmd = Command(c, tx, """
                SELECT rc.id, rc.display_name, rc.phone, v.visits, s.spend, v.last_visit, g.tag_ids, g.tag_names, g.tag_kinds
                FROM public.restaurant_customers rc
                CROSS JOIN LATERAL (
                    SELECT count(*)::int AS visits, max(sc.linked_at) AS last_visit FROM public.dining_session_customers sc
                    WHERE sc.tenant_id = rc.tenant_id AND sc.customer_id = rc.id) v
                CROSS JOIN LATERAL (
                    SELECT COALESCE(sum(b.total_minor), 0)::bigint AS spend FROM public.restaurant_bills b
                    WHERE b.tenant_id = rc.tenant_id AND b.customer_id = rc.id AND b.superseded_at IS NULL) s
                CROSS JOIN LATERAL (
                    SELECT array_agg(t.id ORDER BY lower(t.name)) AS tag_ids, array_agg(t.name ORDER BY lower(t.name)) AS tag_names,
                           array_agg(t.kind ORDER BY lower(t.name)) AS tag_kinds
                    FROM public.customer_tag_links l JOIN public.customer_tags t ON t.id = l.tag_id AND t.tenant_id = l.tenant_id
                    WHERE l.tenant_id = rc.tenant_id AND l.customer_id = rc.id) g
                WHERE rc.tenant_id = @tenant AND rc.erased_at IS NULL
                  AND (@tag IS NULL OR EXISTS (SELECT 1 FROM public.customer_tag_links f
                                               WHERE f.tenant_id = rc.tenant_id AND f.customer_id = rc.id AND f.tag_id = @tag))
                  AND (@digits IS NULL OR strpos(rc.phone, @digits) > 0)
                  AND (@name IS NULL OR strpos(lower(rc.display_name), lower(@name)) > 0)
                ORDER BY v.last_visit DESC NULLS LAST, rc.created_at DESC, rc.id
                LIMIT @limit OFFSET @offset
                """, tenant);
            cmd.Parameters.AddWithValue("digits", NpgsqlTypes.NpgsqlDbType.Text, (object?)digits ?? DBNull.Value);
            cmd.Parameters.AddWithValue("name", NpgsqlTypes.NpgsqlDbType.Text, (object?)name ?? DBNull.Value);
            cmd.Parameters.AddWithValue("tag", NpgsqlTypes.NpgsqlDbType.Uuid, (object?)tag ?? DBNull.Value);
            cmd.Parameters.AddWithValue("limit", limit + 1);
            cmd.Parameters.AddWithValue("offset", offset);
            var rows = new List<CustomerListItem>();
            await using var rd = await cmd.ExecuteReaderAsync(ct);
            while (await rd.ReadAsync(ct))
                rows.Add(new(rd.GetGuid(0), rd.IsDBNull(1) ? null : rd.GetString(1), CustomerRules.Mask(rd.GetString(2)),
                    rd.GetInt32(3), rd.GetInt64(4), rd.IsDBNull(5) ? null : rd.GetFieldValue<DateTimeOffset>(5), ReadTags(rd, 6)));
            return new(200, new(rows.Take(limit).ToArray(), offset, limit, rows.Count > limit));
        }, ct);
    }

    public Task<CustomerResult<CustomerProfile>> ProfileAsync(Guid tenant, Guid outlet, Guid actor, Guid customer, CancellationToken ct)
        => RunAsync(tenant, outlet, actor, Permissions.CustomersRead, false, (c, tx) => ReadProfileAsync(c, tx, tenant, customer, ct), ct);

    private static async Task<CustomerResult<CustomerProfile>> ReadProfileAsync(NpgsqlConnection c, NpgsqlTransaction tx, Guid tenant, Guid customer, CancellationToken ct)
    {
        CustomerProfile profile;
        await using (var cmd = Command(c, tx, """
            SELECT rc.id, rc.phone, rc.display_name, rc.email, rc.birthday, rc.anniversary, rc.created_at, rc.version,
                   v.visits, v.first_visit, v.last_visit, s.bills, s.spend, rc.notes, rc.allergy_note, g.tag_ids, g.tag_names, g.tag_kinds,
                   rc.marketing_consent, rc.consent_at, rc.consent_source, rc.erased_at, to_jsonb(rc)->'gstin' IS NOT NULL, to_jsonb(rc)->>'gstin',
                   to_jsonb(rc)->>'business_name', to_jsonb(rc)->>'business_address'
            FROM public.restaurant_customers rc
            CROSS JOIN LATERAL (
                SELECT count(*)::int AS visits, min(sc.linked_at) AS first_visit, max(sc.linked_at) AS last_visit
                FROM public.dining_session_customers sc WHERE sc.tenant_id = rc.tenant_id AND sc.customer_id = rc.id) v
            CROSS JOIN LATERAL (
                SELECT count(*)::int AS bills, COALESCE(sum(b.total_minor), 0)::bigint AS spend
                FROM public.restaurant_bills b WHERE b.tenant_id = rc.tenant_id AND b.customer_id = rc.id) s
            CROSS JOIN LATERAL (
                    SELECT array_agg(t.id ORDER BY lower(t.name)) AS tag_ids, array_agg(t.name ORDER BY lower(t.name)) AS tag_names,
                           array_agg(t.kind ORDER BY lower(t.name)) AS tag_kinds
                    FROM public.customer_tag_links l JOIN public.customer_tags t ON t.id = l.tag_id AND t.tenant_id = l.tenant_id
                    WHERE l.tenant_id = rc.tenant_id AND l.customer_id = rc.id) g
            WHERE rc.tenant_id = @tenant AND rc.id = @customer
            """, tenant))
        {
            cmd.Parameters.AddWithValue("customer", customer);
            await using var rd = await cmd.ExecuteReaderAsync(ct);
            if (!await rd.ReadAsync(ct)) return new(404, Error: "Customer not found.");
            var bills = rd.GetInt32(11);
            var spend = rd.GetInt64(12);
            profile = new(rd.GetGuid(0), rd.IsDBNull(1) ? null : rd.GetString(1), rd.IsDBNull(2) ? null : rd.GetString(2), rd.IsDBNull(3) ? null : rd.GetString(3),
                rd.IsDBNull(4) ? null : rd.GetFieldValue<DateOnly>(4), rd.IsDBNull(5) ? null : rd.GetFieldValue<DateOnly>(5),
                rd.GetFieldValue<DateTimeOffset>(6), rd.GetInt64(7), rd.GetInt32(8), bills, spend,
                bills == 0 ? 0 : (long)Math.Round(spend / (decimal)bills, MidpointRounding.AwayFromZero),
                rd.IsDBNull(9) ? null : rd.GetFieldValue<DateTimeOffset>(9), rd.IsDBNull(10) ? null : rd.GetFieldValue<DateTimeOffset>(10), [],
                rd.IsDBNull(13) ? null : rd.GetString(13), rd.IsDBNull(14) ? null : rd.GetString(14), ReadTags(rd, 15),
                rd.GetBoolean(18), rd.IsDBNull(19) ? null : rd.GetFieldValue<DateTimeOffset>(19), rd.IsDBNull(20) ? null : rd.GetString(20),
                rd.IsDBNull(21) ? null : rd.GetFieldValue<DateTimeOffset>(21), ReadBusiness(rd, 22));
        }
        var dishes = new List<CustomerDish>();
        await using (var cmd = Command(c, tx, """
            SELECT l.item_name, sum(l.quantity)::int FROM public.restaurant_bill_lines l
            JOIN public.restaurant_bills b ON b.id = l.bill_id AND b.tenant_id = l.tenant_id
            WHERE b.tenant_id = @tenant AND b.customer_id = @customer
            GROUP BY l.item_name ORDER BY 2 DESC, 1 LIMIT 5
            """, tenant))
        {
            cmd.Parameters.AddWithValue("customer", customer);
            await using var rd = await cmd.ExecuteReaderAsync(ct);
            while (await rd.ReadAsync(ct)) dishes.Add(new(rd.GetString(0), rd.GetInt32(1)));
        }
        return new(200, profile with { TopDishes = dishes });
    }

    public Task<CustomerResult<CustomerBillPage>> BillsAsync(Guid tenant, Guid outlet, Guid actor, Guid customer, int offset, int limit, CancellationToken ct)
    {
        if (offset is < 0 or > 100000 || limit is < 1 or > 100) return Task.FromResult(new CustomerResult<CustomerBillPage>(400, Error: "Invalid page."));
        return RunAsync<CustomerBillPage>(tenant, outlet, actor, Permissions.CustomersRead, false, async (c, tx) =>
        {
            await using (var exists = Command(c, tx, "SELECT 1 FROM public.restaurant_customers WHERE tenant_id = @tenant AND id = @customer", tenant))
            {
                exists.Parameters.AddWithValue("customer", customer);
                if (await exists.ExecuteScalarAsync(ct) is null) return new(404, Error: "Customer not found.");
            }
            await using var cmd = Command(c, tx, """
                SELECT b.id, b.bill_number, b.outlet_id, o.name, b.issued_at, b.total_minor, b.status
                FROM public.restaurant_bills b JOIN public.outlets o ON o.id = b.outlet_id AND o.tenant_id = b.tenant_id
                WHERE b.tenant_id = @tenant AND b.customer_id = @customer
                ORDER BY b.issued_at DESC, b.id DESC LIMIT @limit OFFSET @offset
                """, tenant);
            cmd.Parameters.AddWithValue("customer", customer);
            cmd.Parameters.AddWithValue("limit", limit + 1);
            cmd.Parameters.AddWithValue("offset", offset);
            var rows = new List<CustomerBill>();
            await using var rd = await cmd.ExecuteReaderAsync(ct);
            while (await rd.ReadAsync(ct))
                rows.Add(new(rd.GetGuid(0), rd.GetString(1), rd.GetGuid(2), rd.GetString(3), rd.GetFieldValue<DateTimeOffset>(4), rd.GetInt64(5), rd.GetString(6)));
            return new(200, new(rows.Take(limit).ToArray(), offset, limit, rows.Count > limit));
        }, ct);
    }

    public Task<CustomerResult<CustomerPointsPage>> PointsAsync(Guid tenant, Guid outlet, Guid actor, Guid customer, int offset, int limit, CancellationToken ct)
    {
        if (offset is < 0 or > 100000 || limit is < 1 or > 100) return Task.FromResult(new CustomerResult<CustomerPointsPage>(400, Error: "Invalid page."));
        return RunAsync<CustomerPointsPage>(tenant, outlet, actor, Permissions.CustomersRead, false, async (c, tx) =>
        {
            await using (var exists = Command(c, tx, "SELECT 1 FROM public.restaurant_customers WHERE tenant_id = @tenant AND id = @customer", tenant))
            {
                exists.Parameters.AddWithValue("customer", customer);
                if (await exists.ExecuteScalarAsync(ct) is null) return new(404, Error: "Customer not found.");
            }
            var rules = await LoyaltyLedger.ReadRulesAsync(c, tx, tenant, ct);
            if (rules is not { Configured: true } || !await LoyaltyLedger.ReadyAsync(c, tx, ct))
                return new(200, new(false, false, 0, [], offset, limit, false));
            var balance = await LoyaltyLedger.BalanceAsync(c, tx, tenant, customer, ct);
            await using var cmd = Command(c, tx, """
                SELECT e.kind, e.points, e.at, b.bill_number, o.name
                FROM public.customer_loyalty_entries e
                LEFT JOIN public.restaurant_bills b ON b.id = e.bill_id AND b.tenant_id = e.tenant_id
                LEFT JOIN public.outlets o ON o.id = e.outlet_id AND o.tenant_id = e.tenant_id
                WHERE e.tenant_id = @tenant AND e.customer_id = @customer
                ORDER BY e.at DESC, e.id DESC LIMIT @limit OFFSET @offset
                """, tenant);
            cmd.Parameters.AddWithValue("customer", customer);
            cmd.Parameters.AddWithValue("limit", limit + 1);
            cmd.Parameters.AddWithValue("offset", offset);
            var rows = new List<CustomerPointsEntry>();
            await using var rd = await cmd.ExecuteReaderAsync(ct);
            while (await rd.ReadAsync(ct))
                rows.Add(new(rd.GetString(0), rd.GetInt64(1), rd.GetFieldValue<DateTimeOffset>(2),
                    rd.IsDBNull(3) ? null : rd.GetString(3), rd.IsDBNull(4) ? null : rd.GetString(4)));
            return new(200, new(true, rules.Enabled, balance, rows.Take(limit).ToArray(), offset, limit, rows.Count > limit));
        }, ct);
    }

    public Task<CustomerResult<CustomerProfile>> UpdateAsync(Guid tenant, Guid outlet, Guid actor, Guid customer, CustomerUpdate update, CancellationToken ct)
    {
        var (clean, error) = CustomerRules.Validate(update, DateOnly.FromDateTime(DateTime.UtcNow.AddHours(5.5)));
        if (clean is null) return Task.FromResult(new CustomerResult<CustomerProfile>(400, Error: error));
        return RunAsync<CustomerProfile>(tenant, outlet, actor, Permissions.CustomersManage, true, async (c, tx) =>
        {
            await using (var cmd = Command(c, tx, """
                UPDATE public.restaurant_customers
                SET display_name = @name, email = @email, birthday = @birthday, anniversary = @anniversary,
                    notes = @notes, allergy_note = @allergy, version = version + 1, updated_at = now()
                WHERE tenant_id = @tenant AND id = @customer AND version = @version AND erased_at IS NULL
                """, tenant))
            {
                cmd.Parameters.AddWithValue("customer", customer);
                cmd.Parameters.AddWithValue("name", NpgsqlTypes.NpgsqlDbType.Text, (object?)clean.Name ?? DBNull.Value);
                cmd.Parameters.AddWithValue("email", NpgsqlTypes.NpgsqlDbType.Text, (object?)clean.Email ?? DBNull.Value);
                cmd.Parameters.AddWithValue("birthday", NpgsqlTypes.NpgsqlDbType.Date, (object?)clean.Birthday ?? DBNull.Value);
                cmd.Parameters.AddWithValue("anniversary", NpgsqlTypes.NpgsqlDbType.Date, (object?)clean.Anniversary ?? DBNull.Value);
                cmd.Parameters.AddWithValue("notes", NpgsqlTypes.NpgsqlDbType.Text, (object?)clean.Notes ?? DBNull.Value);
                cmd.Parameters.AddWithValue("allergy", NpgsqlTypes.NpgsqlDbType.Text, (object?)clean.AllergyNote ?? DBNull.Value);
                cmd.Parameters.AddWithValue("version", clean.Version!.Value);
                if (await cmd.ExecuteNonQueryAsync(ct) == 0)
                {
                    var current = await ReadProfileAsync(c, tx, tenant, customer, ct);
                    return current.StatusCode == 404 ? current : new(409, Error: current.Data?.ErasedAt is not null
                        ? Erased : "Someone else changed this customer. Reload and try again.");
                }
            }
            return await ReadProfileAsync(c, tx, tenant, customer, ct);
        }, ct);
    }

    public Task<CustomerResult<CustomerProfile>> SetTagsAsync(Guid tenant, Guid outlet, Guid actor, Guid customer, CustomerTagsUpdate update, CancellationToken ct)
    {
        if (update.Version is not long version || version < 0) return Task.FromResult(new CustomerResult<CustomerProfile>(400, Error: "Reload the customer and try again."));
        var ids = (update.TagIds ?? []).Distinct().ToArray();
        if (update.TagIds is null || ids.Length > CustomerRules.MaxTagsPerCustomer || ids.Contains(Guid.Empty))
            return Task.FromResult(new CustomerResult<CustomerProfile>(400, Error: $"Choose up to {CustomerRules.MaxTagsPerCustomer} tags."));
        return RunAsync<CustomerProfile>(tenant, outlet, actor, Permissions.CustomersManage, true, async (c, tx) =>
        {
            if (await LockCustomerAsync(c, tx, tenant, customer, version, ct) is { } refused) return refused;
            await using (var known = Command(c, tx, "SELECT count(*)::int FROM public.customer_tags WHERE tenant_id = @tenant AND id = ANY(@ids)", tenant))
            {
                known.Parameters.AddWithValue("ids", ids);
                if ((int)(await known.ExecuteScalarAsync(ct))! != ids.Length) return new(400, Error: "One of the tags no longer exists. Reload and try again.");
            }
            await using (var write = Command(c, tx, """
                DELETE FROM public.customer_tag_links WHERE tenant_id = @tenant AND customer_id = @customer AND NOT (tag_id = ANY(@ids));
                INSERT INTO public.customer_tag_links (tenant_id, customer_id, tag_id)
                SELECT @tenant, @customer, unnest(@ids) ON CONFLICT DO NOTHING;
                UPDATE public.restaurant_customers SET version = version + 1, updated_at = now() WHERE tenant_id = @tenant AND id = @customer;
                """, tenant))
            {
                write.Parameters.AddWithValue("customer", customer);
                write.Parameters.AddWithValue("ids", ids);
                await write.ExecuteNonQueryAsync(ct);
            }
            return await ReadProfileAsync(c, tx, tenant, customer, ct);
        }, ct);
    }

    public Task<CustomerResult<IReadOnlyList<CustomerTagRow>>> TagsAsync(Guid tenant, Guid outlet, Guid actor, CancellationToken ct)
        => RunAsync<IReadOnlyList<CustomerTagRow>>(tenant, outlet, actor, Permissions.CustomersRead, false, async (c, tx) =>
        {
            return new(200, await ReadTagRowsAsync(c, tx, tenant, null, ct));
        }, ct);

    /// <summary>The restaurant's tags, or one of them. Discounts are read through to_jsonb, so an older database shows none.</summary>
    private static async Task<IReadOnlyList<CustomerTagRow>> ReadTagRowsAsync(NpgsqlConnection c, NpgsqlTransaction tx, Guid tenant, Guid? tag, CancellationToken ct)
    {
        await using var cmd = Command(c, tx, """
            SELECT t.id, t.name, t.kind,
                   (SELECT count(*)::int FROM public.customer_tag_links l WHERE l.tenant_id = t.tenant_id AND l.tag_id = t.id),
                   j->'discount_kind' IS NOT NULL, j->>'discount_kind', (j->>'discount_value')::bigint, (j->>'discount_min_subtotal_minor')::bigint
            FROM public.customer_tags t CROSS JOIN LATERAL to_jsonb(t) j
            WHERE t.tenant_id = @tenant AND (@tag IS NULL OR t.id = @tag) ORDER BY lower(t.name)
            """, tenant);
        cmd.Parameters.AddWithValue("tag", NpgsqlTypes.NpgsqlDbType.Uuid, (object?)tag ?? DBNull.Value);
        var rows = new List<CustomerTagRow>();
        await using var rd = await cmd.ExecuteReaderAsync(ct);
        while (await rd.ReadAsync(ct))
            rows.Add(new(rd.GetGuid(0), rd.GetString(1), rd.GetString(2), rd.GetInt32(3),
                rd.IsDBNull(5) ? null : new(rd.GetString(5), rd.GetInt64(6), rd.GetInt64(7)), rd.GetBoolean(4)));
        return rows;
    }

    /// <summary>Sets or removes a tag's discount. Only people who manage the restaurant may, as with coupons.</summary>
    public Task<CustomerResult<CustomerTagRow>> SetTagDiscountAsync(Guid tenant, Guid outlet, Guid actor, Guid tag, CustomerTagDiscount discount, CancellationToken ct)
    {
        if (CustomerRules.TagDiscountError(discount) is { } error) return Task.FromResult(new CustomerResult<CustomerTagRow>(400, Error: error));
        return RunAsync<CustomerTagRow>(tenant, outlet, actor, Permissions.TenantManage, true, async (c, tx) =>
        {
            await using (var cmd = Command(c, tx, """
                UPDATE public.customer_tags
                SET discount_kind = @kind, discount_value = @value, discount_min_subtotal_minor = @minimum
                WHERE tenant_id = @tenant AND id = @tag
                """, tenant))
            {
                var none = discount.Kind is null;
                cmd.Parameters.AddWithValue("tag", tag);
                cmd.Parameters.AddWithValue("kind", NpgsqlTypes.NpgsqlDbType.Text, (object?)discount.Kind ?? DBNull.Value);
                cmd.Parameters.AddWithValue("value", NpgsqlTypes.NpgsqlDbType.Bigint, none ? DBNull.Value : discount.Value);
                cmd.Parameters.AddWithValue("minimum", none ? 0L : discount.MinSubtotalMinor);
                if (await cmd.ExecuteNonQueryAsync(ct) == 0) return new(404, Error: "Tag not found.");
            }
            return new(200, (await ReadTagRowsAsync(c, tx, tenant, tag, ct)).Single());
        }, ct);
    }

    public Task<CustomerResult<CustomerTagRow>> CreateTagAsync(Guid tenant, Guid outlet, Guid actor, CustomerTagInput input, CancellationToken ct)
    {
        var (name, kind, error) = CustomerRules.ValidateTag(input);
        if (error is not null) return Task.FromResult(new CustomerResult<CustomerTagRow>(400, Error: error));
        return RunAsync<CustomerTagRow>(tenant, outlet, actor, Permissions.CustomersManage, true, async (c, tx) =>
        {
            await using (var gate = Command(c, tx, """
                SELECT pg_advisory_xact_lock(hashtextextended('customer_tags:' || @tenant::text, 0));
                SELECT count(*)::int FROM public.customer_tags WHERE tenant_id = @tenant;
                """, tenant))
            {
                await using var rd = await gate.ExecuteReaderAsync(ct);
                await rd.NextResultAsync(ct);
                await rd.ReadAsync(ct);
                if (rd.GetInt32(0) >= CustomerRules.MaxTags) return new(409, Error: $"A restaurant can have up to {CustomerRules.MaxTags} tags.");
            }
            await using var cmd = Command(c, tx, "INSERT INTO public.customer_tags (tenant_id, name, kind) VALUES (@tenant, @name, @kind) RETURNING id", tenant);
            cmd.Parameters.AddWithValue("name", name!);
            cmd.Parameters.AddWithValue("kind", kind!);
            try { return new(200, new((Guid)(await cmd.ExecuteScalarAsync(ct))!, name!, kind!, 0)); }
            catch (PostgresException e) when (e.SqlState == PostgresErrorCodes.UniqueViolation) { return new(409, Error: "A tag with this name already exists."); }
        }, ct);
    }

    public Task<CustomerResult<CustomerTagRow>> UpdateTagAsync(Guid tenant, Guid outlet, Guid actor, Guid tag, CustomerTagInput input, CancellationToken ct)
    {
        var (name, kind, error) = CustomerRules.ValidateTag(input);
        if (error is not null) return Task.FromResult(new CustomerResult<CustomerTagRow>(400, Error: error));
        return RunAsync<CustomerTagRow>(tenant, outlet, actor, Permissions.CustomersManage, true, async (c, tx) =>
        {
            await using var cmd = Command(c, tx, """
                UPDATE public.customer_tags t SET name = @name, kind = @kind WHERE t.tenant_id = @tenant AND t.id = @tag
                """, tenant);
            cmd.Parameters.AddWithValue("tag", tag);
            cmd.Parameters.AddWithValue("name", name!);
            cmd.Parameters.AddWithValue("kind", kind!);
            try
            {
                if (await cmd.ExecuteNonQueryAsync(ct) == 0) return new(404, Error: "Tag not found.");
                return new(200, (await ReadTagRowsAsync(c, tx, tenant, tag, ct)).Single());
            }
            catch (PostgresException e) when (e.SqlState == PostgresErrorCodes.UniqueViolation) { return new(409, Error: "A tag with this name already exists."); }
        }, ct);
    }

    public Task<CustomerResult<bool>> DeleteTagAsync(Guid tenant, Guid outlet, Guid actor, Guid tag, CancellationToken ct)
        => RunAsync<bool>(tenant, outlet, actor, Permissions.CustomersManage, true, async (c, tx) =>
        {
            await using var cmd = Command(c, tx, "DELETE FROM public.customer_tags WHERE tenant_id = @tenant AND id = @tag", tenant);
            cmd.Parameters.AddWithValue("tag", tag);
            return await cmd.ExecuteNonQueryAsync(ct) == 0 ? new(404, Error: "Tag not found.") : new(200, true);
        }, ct);

    private const string Erased = "This customer was erased, so their details can no longer change.";

    /// <summary>Locks the customer row and refuses a missing, erased or changed customer.</summary>
    private static async Task<CustomerResult<CustomerProfile>?> LockCustomerAsync(NpgsqlConnection c, NpgsqlTransaction tx, Guid tenant, Guid customer,
        long? version, CancellationToken ct)
    {
        await using var cmd = Command(c, tx, "SELECT version, erased_at IS NOT NULL FROM public.restaurant_customers WHERE tenant_id = @tenant AND id = @customer FOR UPDATE", tenant);
        cmd.Parameters.AddWithValue("customer", customer);
        await using var rd = await cmd.ExecuteReaderAsync(ct);
        if (!await rd.ReadAsync(ct)) return new(404, Error: "Customer not found.");
        if (rd.GetBoolean(1)) return new(409, Error: Erased);
        if (version is long expected && rd.GetInt64(0) != expected) return new(409, Error: "Someone else changed this customer. Reload and try again.");
        return null;
    }

    /// <summary>
    /// Writes a consent change and logs it. A choice that is already recorded changes nothing. Used by the profile and
    /// by the ticket, which has no version to check.
    /// </summary>
    internal static async Task<CustomerResult<CustomerProfile>?> WriteConsentAsync(NpgsqlConnection c, NpgsqlTransaction tx, Guid tenant, Guid customer,
        Guid actor, bool consent, string source, long? version, CancellationToken ct)
    {
        if (await LockCustomerAsync(c, tx, tenant, customer, version, ct) is { } refused) return refused;
        await using var cmd = Command(c, tx, """
            WITH changed AS (
                UPDATE public.restaurant_customers
                SET marketing_consent = @consent, consent_at = now(), consent_source = @source, consent_by = @actor,
                    version = version + 1, updated_at = now()
                WHERE tenant_id = @tenant AND id = @customer AND marketing_consent IS DISTINCT FROM @consent
                RETURNING id)
            INSERT INTO public.customer_data_events (tenant_id, customer_id, action, actor, detail)
            SELECT @tenant, id, CASE WHEN @consent THEN 'consent_given' ELSE 'consent_withdrawn' END, @actor, jsonb_build_object('source', @source)
            FROM changed
            """, tenant);
        cmd.Parameters.AddWithValue("customer", customer);
        cmd.Parameters.AddWithValue("consent", consent);
        cmd.Parameters.AddWithValue("source", source);
        cmd.Parameters.AddWithValue("actor", actor);
        await cmd.ExecuteNonQueryAsync(ct);
        return null;
    }

    public Task<CustomerResult<CustomerProfile>> SetConsentAsync(Guid tenant, Guid outlet, Guid actor, Guid customer, CustomerConsentUpdate update, CancellationToken ct)
    {
        if (update.Consent is not bool consent || update.Version is not long version || version < 0)
            return Task.FromResult(new CustomerResult<CustomerProfile>(400, Error: "Choose whether the customer agrees, then try again."));
        return RunAsync<CustomerProfile>(tenant, outlet, actor, Permissions.CustomersManage, true, async (c, tx) =>
            await WriteConsentAsync(c, tx, tenant, customer, actor, consent, "profile", version, ct)
                ?? await ReadProfileAsync(c, tx, tenant, customer, ct), ct);
    }

    /// <summary>Saves or clears checked business details. Used by the profile and by the ticket, which has no version to check.</summary>
    internal static async Task<CustomerResult<CustomerProfile>?> WriteBusinessAsync(NpgsqlConnection c, NpgsqlTransaction tx, Guid tenant, Guid customer,
        CustomerBusiness business, long? version, CancellationToken ct)
    {
        if (await LockCustomerAsync(c, tx, tenant, customer, version, ct) is { } refused) return refused;
        await using var cmd = Command(c, tx, """
            UPDATE public.restaurant_customers
            SET gstin = @gstin, business_name = @name, business_address = @address, version = version + 1, updated_at = now()
            WHERE tenant_id = @tenant AND id = @customer
              AND (gstin, business_name, business_address) IS DISTINCT FROM (@gstin, @name, @address)
            """, tenant);
        cmd.Parameters.AddWithValue("customer", customer);
        cmd.Parameters.AddWithValue("gstin", NpgsqlTypes.NpgsqlDbType.Text, (object?)business.Gstin ?? DBNull.Value);
        cmd.Parameters.AddWithValue("name", NpgsqlTypes.NpgsqlDbType.Text, (object?)business.Name ?? DBNull.Value);
        cmd.Parameters.AddWithValue("address", NpgsqlTypes.NpgsqlDbType.Text, (object?)business.Address ?? DBNull.Value);
        await cmd.ExecuteNonQueryAsync(ct);
        return null;
    }

    public Task<CustomerResult<CustomerProfile>> SetBusinessAsync(Guid tenant, Guid outlet, Guid actor, Guid customer, CustomerBusinessUpdate update, CancellationToken ct)
    {
        if (update.Version is not long version || version < 0)
            return Task.FromResult(new CustomerResult<CustomerProfile>(400, Error: "Reload the customer and try again."));
        var (business, error) = CustomerRules.ValidateBusiness(update.Gstin, update.Name, update.Address);
        if (business is null) return Task.FromResult(new CustomerResult<CustomerProfile>(400, Error: error));
        return RunAsync<CustomerProfile>(tenant, outlet, actor, Permissions.CustomersManage, true, async (c, tx) =>
            await WriteBusinessAsync(c, tx, tenant, customer, business, version, ct)
                ?? await ReadProfileAsync(c, tx, tenant, customer, ct), ct);
    }

    public Task<CustomerResult<IReadOnlyList<CustomerExportRow>>> ExportAsync(Guid tenant, Guid outlet, Guid actor, bool consentedOnly, CancellationToken ct)
        => RunAsync<IReadOnlyList<CustomerExportRow>>(tenant, outlet, actor, Permissions.CustomersExport, true, async (c, tx) =>
        {
            var rows = new List<CustomerExportRow>();
            await using (var cmd = Command(c, tx, """
                SELECT rc.display_name, rc.phone, rc.email, rc.birthday, rc.anniversary, v.visits, s.spend, v.last_visit,
                       COALESCE(g.names, ''), rc.marketing_consent, rc.consent_at, rc.created_at
                FROM public.restaurant_customers rc
                CROSS JOIN LATERAL (
                    SELECT count(*)::int AS visits, max(sc.linked_at) AS last_visit FROM public.dining_session_customers sc
                    WHERE sc.tenant_id = rc.tenant_id AND sc.customer_id = rc.id) v
                CROSS JOIN LATERAL (
                    SELECT COALESCE(sum(b.total_minor), 0)::bigint AS spend FROM public.restaurant_bills b
                    WHERE b.tenant_id = rc.tenant_id AND b.customer_id = rc.id AND b.superseded_at IS NULL) s
                CROSS JOIN LATERAL (
                    SELECT string_agg(t.name, '; ' ORDER BY lower(t.name)) AS names
                    FROM public.customer_tag_links l JOIN public.customer_tags t ON t.id = l.tag_id AND t.tenant_id = l.tenant_id
                    WHERE l.tenant_id = rc.tenant_id AND l.customer_id = rc.id) g
                WHERE rc.tenant_id = @tenant AND rc.erased_at IS NULL AND (NOT @consented OR rc.marketing_consent)
                ORDER BY rc.created_at, rc.id
                LIMIT @max
                """, tenant))
            {
                cmd.Parameters.AddWithValue("consented", consentedOnly);
                cmd.Parameters.AddWithValue("max", CustomerCsv.MaxRows + 1);
                await using var rd = await cmd.ExecuteReaderAsync(ct);
                while (await rd.ReadAsync(ct))
                    rows.Add(new(rd.IsDBNull(0) ? null : rd.GetString(0), rd.GetString(1), rd.IsDBNull(2) ? null : rd.GetString(2),
                        rd.IsDBNull(3) ? null : rd.GetFieldValue<DateOnly>(3), rd.IsDBNull(4) ? null : rd.GetFieldValue<DateOnly>(4),
                        rd.GetInt32(5), rd.GetInt64(6), rd.IsDBNull(7) ? null : rd.GetFieldValue<DateTimeOffset>(7), rd.GetString(8),
                        rd.GetBoolean(9), rd.IsDBNull(10) ? null : rd.GetFieldValue<DateTimeOffset>(10), rd.GetFieldValue<DateTimeOffset>(11)));
            }
            if (rows.Count > CustomerCsv.MaxRows)
                return new(413, Error: $"More than {CustomerCsv.MaxRows:N0} customers. Export only those who agreed to offers, or ask support for a full export.");
            await using (var log = Command(c, tx, """
                INSERT INTO public.customer_data_events (tenant_id, action, actor, detail)
                VALUES (@tenant, 'exported', @actor, jsonb_build_object('rows', @rows, 'consentedOnly', @consented))
                """, tenant))
            {
                log.Parameters.AddWithValue("actor", actor);
                log.Parameters.AddWithValue("rows", rows.Count);
                log.Parameters.AddWithValue("consented", consentedOnly);
                await log.ExecuteNonQueryAsync(ct);
            }
            return new(200, rows);
        }, ct);

    public Task<CustomerResult<CustomerProfile>> EraseAsync(Guid tenant, Guid outlet, Guid actor, Guid customer, CustomerEraseRequest request, CancellationToken ct)
    {
        if (request.Version is not long version || version < 0)
            return Task.FromResult(new CustomerResult<CustomerProfile>(400, Error: "Reload the customer and try again."));
        return RunAsync<CustomerProfile>(tenant, outlet, actor, Permissions.CustomersErase, true, async (c, tx) =>
        {
            if (await LockCustomerAsync(c, tx, tenant, customer, version, ct) is { } refused) return refused;
            await using (var open = Command(c, tx, """
                SELECT EXISTS (SELECT 1 FROM public.dining_session_customers sc
                               JOIN public.dining_sessions s ON s.id = sc.session_id AND s.tenant_id = sc.tenant_id
                               WHERE sc.tenant_id = @tenant AND sc.customer_id = @customer AND s.closed_at IS NULL)
                """, tenant))
            {
                open.Parameters.AddWithValue("customer", customer);
                if ((bool)(await open.ExecuteScalarAsync(ct))!)
                    return new(409, Error: "This customer is on an open table or takeaway order. Remove them there, or close it, then erase.");
            }
            // Bills already issued to the business keep its GSTIN, name and address, because a tax invoice must show its buyer.
            if ((await ReadProfileAsync(c, tx, tenant, customer, ct)).Data?.Business is not null)
                await WriteBusinessAsync(c, tx, tenant, customer, new(null, null, null), version, ct);
            await LoyaltyLedger.EraseAsync(c, tx, tenant, customer, actor, ct);
            await using (var erase = Command(c, tx, """
                WITH person AS (
                    SELECT phone FROM public.restaurant_customers WHERE tenant_id = @tenant AND id = @customer),
                bills AS (
                    UPDATE public.restaurant_bills b
                    SET customer_phone_hash = encode(sha256(convert_to(b.tenant_id::text || ':' || p.phone, 'UTF8')), 'hex'),
                        customer_phone = NULL, customer_name = NULL
                    FROM person p
                    WHERE b.tenant_id = @tenant AND b.customer_id = @customer
                    RETURNING b.id),
                untagged AS (
                    DELETE FROM public.customer_tag_links WHERE tenant_id = @tenant AND customer_id = @customer RETURNING tag_id),
                blanked AS (
                    UPDATE public.restaurant_customers
                    SET phone = NULL, display_name = NULL, email = NULL, birthday = NULL, anniversary = NULL, notes = NULL,
                        allergy_note = NULL, marketing_consent = false, consent_at = NULL, consent_source = NULL, consent_by = NULL,
                        erased_at = now(), version = version + 1, updated_at = now()
                    WHERE tenant_id = @tenant AND id = @customer
                    RETURNING id)
                INSERT INTO public.customer_data_events (tenant_id, customer_id, action, actor, detail)
                SELECT @tenant, id, 'erased', @actor,
                       jsonb_build_object('bills', (SELECT count(*) FROM bills), 'tags', (SELECT count(*) FROM untagged))
                FROM blanked
                """, tenant))
            {
                erase.Parameters.AddWithValue("customer", customer);
                erase.Parameters.AddWithValue("actor", actor);
                await erase.ExecuteNonQueryAsync(ct);
            }
            return await ReadProfileAsync(c, tx, tenant, customer, ct);
        }, ct);
    }
}
