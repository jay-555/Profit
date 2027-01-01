using HospitalityOS.Application.Abstractions.Tenancy;
using Microsoft.Extensions.Configuration;
using Npgsql;
using NpgsqlTypes;

namespace HospitalityOS.Infrastructure.Persistence;

/// <summary>Menu and orders for guests who scanned a table code. The code decides the tenant, outlet and table; nothing else from the phone does.</summary>
public sealed class GuestOrderRepository(IConfiguration configuration) : IGuestOrderRepository
{
    private readonly string connectionString = configuration.GetConnectionString("DefaultConnection")
        ?? throw new InvalidOperationException("ConnectionStrings:DefaultConnection must be configured.");

    private sealed record ScannedTable(Guid Tenant, Guid Outlet, Guid Table, string Label, string RestaurantName, string OutletName, string Currency);

    public async Task<GuestMenu?> MenuAsync(string token, CancellationToken ct)
    {
        try
        {
            await using var connection = await OpenAsync(ct);
            if (await FindTableAsync(connection, null, token, ct) is not { } table) return null;
            var (_, note) = await VisitAsync(connection, null, table, ct);
            return await LoadMenuAsync(connection, null, table, note, ct);
        }
        catch (PostgresException e) when (e.SqlState == PostgresErrorCodes.UndefinedTable) { return null; }
    }

    public async Task<GuestOrderResult> PlaceAsync(string token, string guestKey, GuestOrderSubmission submission, CancellationToken ct)
    {
        var keyHash = GuestKey.Hash(guestKey);
        try
        {
            await using var connection = await OpenAsync(ct);
            await using var transaction = await connection.BeginTransactionAsync(ct);
            // The code row is locked, so orders from one table are checked and saved one at a time.
            if (await FindTableAsync(connection, transaction, token, ct) is not { } table) return new(404);

            // Sent again after a lost reply: answer with the order already saved.
            var saved = await LoadOrdersAsync(connection, transaction, table.Tenant, table.Outlet, table.Table, keyHash, submission.RequestId, ct);
            if (saved.Count == 1) return new(200, saved[0]);

            var (session, note) = await VisitAsync(connection, transaction, table, ct);
            if (note is not null) return new(409, Error: note);
            if (await CountWaitingAsync(connection, transaction, table, ct) >= GuestOrderRules.MaxWaitingPerTable)
                return new(409, Error: "This table already has orders waiting for staff. Please wait until they are accepted.");

            var menu = await LoadMenuAsync(connection, transaction, table, null, ct);
            if (GuestOrderRules.Price(menu, submission.Lines) is not { } lines || GuestOrderRules.Subtotal(lines) != submission.ExpectedSubtotal)
                return new(409, Error: GuestOrderRules.MenuChanged);

            await InsertAsync(connection, transaction, table, session, keyHash, submission, lines, ct);
            var order = (await LoadOrdersAsync(connection, transaction, table.Tenant, table.Outlet, table.Table, keyHash, submission.RequestId, ct)).Single();
            await transaction.CommitAsync(ct);
            return new(201, order);
        }
        catch (PostgresException e) when (e.SqlState == PostgresErrorCodes.UndefinedTable) { return new(404); }
        catch (PostgresException e) when (e.SqlState == PostgresErrorCodes.UniqueViolation)
        {
            return new(409, Error: "This order could not be saved. Refresh the page and try again.");
        }
    }

    public async Task<IReadOnlyList<GuestOrderView>> OrdersAsync(string token, string guestKey, CancellationToken ct)
    {
        try
        {
            await using var connection = await OpenAsync(ct);
            Guid tenant, outlet, table;
            await using (var code = new NpgsqlCommand("SELECT tenant_id, outlet_id, table_id FROM public.dining_table_qr_codes WHERE token = @token", connection))
            {
                code.Parameters.AddWithValue("token", token);
                await using var reader = await code.ExecuteReaderAsync(ct);
                if (!await reader.ReadAsync(ct)) return [];
                (tenant, outlet, table) = (reader.GetGuid(0), reader.GetGuid(1), reader.GetGuid(2));
            }
            return await LoadOrdersAsync(connection, null, tenant, outlet, table, GuestKey.Hash(guestKey), null, ct);
        }
        catch (PostgresException e) when (e.SqlState == PostgresErrorCodes.UndefinedTable) { return []; }
    }

    private static async Task<ScannedTable?> FindTableAsync(NpgsqlConnection connection, NpgsqlTransaction? transaction, string token, CancellationToken ct)
    {
        await using var command = new NpgsqlCommand("""
            SELECT q.tenant_id, q.outlet_id, q.table_id, d.label, t.name, o.name, t.currency
              FROM public.dining_table_qr_codes q
              JOIN public.outlet_qr_settings s ON s.outlet_id = q.outlet_id AND s.tenant_id = q.tenant_id AND s.enabled
              JOIN public.dining_tables d ON d.id = q.table_id AND d.outlet_id = q.outlet_id
              JOIN public.outlets o ON o.id = q.outlet_id AND o.tenant_id = q.tenant_id AND o.is_active
              JOIN public.tenants t ON t.id = q.tenant_id AND t.is_active
             WHERE q.token = @token AND q.replaced_at IS NULL
            """ + (transaction is null ? "" : " FOR UPDATE OF q"), connection, transaction);
        command.Parameters.AddWithValue("token", token);
        await using var reader = await command.ExecuteReaderAsync(ct);
        return await reader.ReadAsync(ct)
            ? new(reader.GetGuid(0), reader.GetGuid(1), reader.GetGuid(2), reader.GetString(3), reader.GetString(4), reader.GetString(5), reader.GetString(6))
            : null;
    }

    /// <summary>The visit open at the table, if any, and why the table cannot order now, or null when it can.</summary>
    private static async Task<(Guid? Session, string? Note)> VisitAsync(NpgsqlConnection connection, NpgsqlTransaction? transaction, ScannedTable table, CancellationToken ct)
    {
        await using var command = Scoped(connection, transaction, """
            SELECT s.id, l.status = 'cleaning',
                   EXISTS (SELECT 1 FROM public.restaurant_bills b
                            WHERE b.session_id = s.id AND b.tenant_id = @tenant AND b.outlet_id = @outlet AND b.superseded_at IS NULL)
              FROM public.live_dining_tables l
              LEFT JOIN public.dining_session_table_assignments a
                ON a.table_id = l.table_id AND a.tenant_id = @tenant AND a.outlet_id = @outlet AND a.released_at IS NULL
              LEFT JOIN public.dining_sessions s
                ON s.id = a.session_id AND s.tenant_id = @tenant AND s.outlet_id = @outlet AND s.closed_at IS NULL
             WHERE l.table_id = @table AND l.tenant_id = @tenant AND l.outlet_id = @outlet
            """, table.Tenant, table.Outlet);
        command.Parameters.AddWithValue("table", table.Table);
        await using var reader = await command.ExecuteReaderAsync(ct);
        // A table nobody has used yet has no live row. It is free.
        if (!await reader.ReadAsync(ct)) return (null, null);
        Guid? session = reader.IsDBNull(0) ? null : reader.GetGuid(0);
        if (reader.GetBoolean(1)) return (session, "This table is being cleaned. Please ask a staff member to order.");
        if (reader.GetBoolean(2)) return (session, "The bill for this table is ready. Please ask a staff member to order more.");
        return (session, null);
    }

    private static async Task<long> CountWaitingAsync(NpgsqlConnection connection, NpgsqlTransaction transaction, ScannedTable table, CancellationToken ct)
    {
        await using (var expire = Scoped(connection, transaction, """
            UPDATE public.guest_order_requests SET status = 'expired'
             WHERE table_id = @table AND tenant_id = @tenant AND outlet_id = @outlet AND status = 'waiting' AND expires_at <= now()
            """, table.Tenant, table.Outlet))
        {
            expire.Parameters.AddWithValue("table", table.Table);
            await expire.ExecuteNonQueryAsync(ct);
        }
        await using var count = Scoped(connection, transaction, """
            SELECT count(*) FROM public.guest_order_requests
             WHERE table_id = @table AND tenant_id = @tenant AND outlet_id = @outlet AND status = 'waiting'
            """, table.Tenant, table.Outlet);
        count.Parameters.AddWithValue("table", table.Table);
        return (long)(await count.ExecuteScalarAsync(ct))!;
    }

    /// <summary>
    /// The dishes a guest can order now, with this outlet's prices. The conditions match the ones used when staff send a round.
    /// Open price dishes are left out because only staff can type their price.
    /// </summary>
    private async Task<GuestMenu> LoadMenuAsync(NpgsqlConnection connection, NpgsqlTransaction? transaction, ScannedTable table, string? note, CancellationToken ct)
    {
        var extras = await MenuExtrasSql.ForAsync(connection, transaction, ct);
        var area = $"(SELECT seat.area_id FROM public.dining_tables seat WHERE seat.id = '{table.Table:D}'::uuid)";
        var variants = new Dictionary<Guid, List<GuestMenuVariant>>();
        var withVariants = new HashSet<Guid>();
        await using (var command = Scoped(connection, transaction, OutletPricingSql.Apply(configuration, $"""
            SELECT v.menu_item_id, v.id, v.name, coalesce({extras.AreaPrice(area, "v.id")}, v.price), v.is_available
              FROM public.menu_item_variants v JOIN public.menu_items m ON m.id = v.menu_item_id WHERE v.tenant_id = @tenant ORDER BY v.sort_order, v.name
            """), table.Tenant, table.Outlet))
        await using (var reader = await command.ExecuteReaderAsync(ct))
            while (await reader.ReadAsync(ct))
            {
                withVariants.Add(reader.GetGuid(0));
                if (reader.GetBoolean(4)) AddTo(variants, reader.GetGuid(0), new(reader.GetGuid(1), reader.GetString(2), reader.GetDecimal(3)));
            }

        var options = new Dictionary<Guid, List<GuestMenuOption>>();
        await using (var command = Scoped(connection, transaction, OutletPricingSql.Apply(configuration, """
            SELECT x.modifier_group_id, x.id, x.name, x.price, x.dietary_type
              FROM public.modifier_options x WHERE x.tenant_id = @tenant AND x.is_available ORDER BY x.sort_order, x.name
            """), table.Tenant, table.Outlet))
        await using (var reader = await command.ExecuteReaderAsync(ct))
            while (await reader.ReadAsync(ct))
                AddTo(options, reader.GetGuid(0), new(reader.GetGuid(1), reader.GetString(2), reader.GetDecimal(3), reader.GetString(4)));

        var groups = new Dictionary<Guid, List<GuestMenuGroup>>();
        await using (var command = Scoped(connection, transaction, """
            SELECT menu_item_id, id, name, min_selections, max_selections
              FROM public.modifier_groups WHERE tenant_id = @tenant ORDER BY sort_order, name
            """, table.Tenant, table.Outlet))
        await using (var reader = await command.ExecuteReaderAsync(ct))
            while (await reader.ReadAsync(ct))
                AddTo(groups, reader.GetGuid(0), new(reader.GetGuid(1), reader.GetString(2), reader.GetInt32(3), reader.GetInt32(4),
                    options.GetValueOrDefault(reader.GetGuid(1)) ?? []));

        var categories = new List<GuestMenuCategory>();
        await using (var command = Scoped(connection, transaction, OutletPricingSql.Apply(configuration, $"""
            SELECT k.id, k.name, m.id, m.name, m.description, m.dietary_type, m.is_bestseller,
                   coalesce({extras.AreaPrice(area, "NULL::uuid")}, o.price_override, m.base_price), m.image_url
              FROM public.menu_items m
              JOIN public.menu_categories k ON k.id = m.category_id AND k.tenant_id = m.tenant_id
              LEFT JOIN public.outlet_menu_items o ON o.menu_item_id = m.id AND o.tenant_id = @tenant AND o.outlet_id = @outlet
             WHERE m.tenant_id = @tenant AND m.archived_at IS NULL AND m.is_available
               AND k.is_active AND k.archived_at IS NULL AND coalesce(o.is_enabled, true) AND coalesce(o.is_available, true)
               AND char_length(btrim(m.name)) BETWEEN 1 AND 200
               AND NOT coalesce((to_jsonb(m)->>'is_open_price')::boolean, false) AND {extras.OnSale}
             ORDER BY k.sort_order, k.name, k.id, m.name, m.id
            """), table.Tenant, table.Outlet))
        await using (var reader = await command.ExecuteReaderAsync(ct))
        {
            List<GuestMenuItem> items = [];
            while (await reader.ReadAsync(ct))
            {
                var id = reader.GetGuid(2);
                var itemVariants = variants.GetValueOrDefault(id) ?? [];
                var itemGroups = groups.GetValueOrDefault(id) ?? [];
                // Every size is sold out, or a required choice has too few options left: the dish cannot be ordered.
                if (withVariants.Contains(id) && itemVariants.Count == 0) continue;
                if (itemGroups.Any(group => group.Options.Count < group.MinSelections)) continue;
                if (categories.Count == 0 || categories[^1].Id != reader.GetGuid(0))
                {
                    items = [];
                    categories.Add(new(reader.GetGuid(0), reader.GetString(1), items));
                }
                items.Add(new(id, reader.GetString(3), reader.IsDBNull(4) ? null : reader.GetString(4), reader.GetString(5), reader.GetBoolean(6),
                    reader.GetDecimal(7), itemVariants, itemGroups.Where(group => group.Options.Count > 0).ToArray(),
                    reader.IsDBNull(8) ? null : reader.GetString(8)));
            }
        }
        return new(table.RestaurantName, table.OutletName, table.Label, table.Currency, note, categories);
    }

    private static async Task InsertAsync(NpgsqlConnection connection, NpgsqlTransaction transaction, ScannedTable table, Guid? session,
        string keyHash, GuestOrderSubmission submission, IReadOnlyList<PricedGuestOrderLine> lines, CancellationToken ct)
    {
        await using (var request = Scoped(connection, transaction, """
            INSERT INTO public.guest_order_requests
                   (id, tenant_id, outlet_id, table_id, table_label, session_id, guest_key_hash, expected_subtotal, expires_at)
            VALUES (@request, @tenant, @outlet, @table, left(@label, 40), @session, @key, @subtotal, now() + @waiting)
            """, table.Tenant, table.Outlet))
        {
            request.Parameters.AddWithValue("request", submission.RequestId);
            request.Parameters.AddWithValue("table", table.Table);
            request.Parameters.AddWithValue("label", table.Label);
            request.Parameters.AddWithValue("session", NpgsqlDbType.Uuid, (object?)session ?? DBNull.Value);
            request.Parameters.AddWithValue("key", keyHash);
            request.Parameters.AddWithValue("subtotal", submission.ExpectedSubtotal);
            request.Parameters.AddWithValue("waiting", GuestOrderRules.WaitingTime);
            await request.ExecuteNonQueryAsync(ct);
        }
        for (var i = 0; i < lines.Count; i++)
        {
            var line = lines[i];
            await using var item = Scoped(connection, transaction, """
                INSERT INTO public.guest_order_request_items
                       (id, request_id, tenant_id, outlet_id, line_number, menu_item_id, variant_id, modifier_option_ids,
                        quantity, notes, item_name, variant_name, option_names, unit_price)
                VALUES (gen_random_uuid(), @request, @tenant, @outlet, @number, @item, @variant, @options,
                        @quantity, @notes, @name, @variantName, @optionNames, @price)
                """, table.Tenant, table.Outlet);
            item.Parameters.AddWithValue("request", submission.RequestId);
            item.Parameters.AddWithValue("number", i + 1);
            item.Parameters.AddWithValue("item", line.Line.MenuItemId);
            item.Parameters.AddWithValue("variant", NpgsqlDbType.Uuid, (object?)line.Line.VariantId ?? DBNull.Value);
            item.Parameters.AddWithValue("options", line.Line.ModifierOptionIds.ToArray());
            item.Parameters.AddWithValue("quantity", line.Line.Quantity);
            item.Parameters.AddWithValue("notes", NpgsqlDbType.Text, (object?)line.Line.Notes ?? DBNull.Value);
            item.Parameters.AddWithValue("name", line.ItemName);
            item.Parameters.AddWithValue("variantName", NpgsqlDbType.Text, (object?)line.VariantName ?? DBNull.Value);
            item.Parameters.AddWithValue("optionNames", line.OptionNames.ToArray());
            item.Parameters.AddWithValue("price", line.UnitPrice);
            await item.ExecuteNonQueryAsync(ct);
        }
    }

    private static async Task<IReadOnlyList<GuestOrderView>> LoadOrdersAsync(NpgsqlConnection connection, NpgsqlTransaction? transaction,
        Guid tenant, Guid outlet, Guid table, string keyHash, Guid? request, CancellationToken ct)
    {
        await using var command = Scoped(connection, transaction, """
            SELECT r.id, CASE WHEN r.status = 'waiting' AND r.expires_at <= now() THEN 'expired' ELSE r.status END,
                   r.expected_subtotal, r.created_at, r.decline_reason,
                   i.item_name, i.variant_name, i.option_names, i.quantity, i.notes, i.unit_price
              FROM public.guest_order_requests r
              JOIN public.guest_order_request_items i ON i.request_id = r.id AND i.tenant_id = r.tenant_id AND i.outlet_id = r.outlet_id
             WHERE r.tenant_id = @tenant AND r.outlet_id = @outlet AND r.table_id = @table AND r.guest_key_hash = @key
               AND r.created_at > now() - interval '12 hours' AND (@request IS NULL OR r.id = @request)
             ORDER BY r.created_at DESC, r.id, i.line_number
            """, tenant, outlet);
        command.Parameters.AddWithValue("table", table);
        command.Parameters.AddWithValue("key", keyHash);
        command.Parameters.AddWithValue("request", NpgsqlDbType.Uuid, (object?)request ?? DBNull.Value);
        var orders = new List<GuestOrderView>();
        List<GuestOrderLineView> lines = [];
        await using var reader = await command.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
        {
            if (orders.Count == 0 || orders[^1].Id != reader.GetGuid(0))
            {
                lines = [];
                orders.Add(new(reader.GetGuid(0), reader.GetString(1), reader.GetDecimal(2), reader.GetFieldValue<DateTimeOffset>(3),
                    reader.IsDBNull(4) ? null : reader.GetString(4), lines));
            }
            lines.Add(new(reader.GetString(5), reader.IsDBNull(6) ? null : reader.GetString(6), reader.GetFieldValue<string[]>(7),
                reader.GetInt32(8), reader.IsDBNull(9) ? null : reader.GetString(9), reader.GetDecimal(10)));
        }
        return orders;
    }

    private static void AddTo<T>(Dictionary<Guid, List<T>> lists, Guid key, T value)
    {
        if (!lists.TryGetValue(key, out var list)) lists[key] = list = [];
        list.Add(value);
    }

    private async Task<NpgsqlConnection> OpenAsync(CancellationToken ct)
    {
        var connection = new NpgsqlConnection(connectionString);
        await connection.OpenAsync(ct);
        return connection;
    }

    private static NpgsqlCommand Scoped(NpgsqlConnection connection, NpgsqlTransaction? transaction, string sql, Guid tenant, Guid outlet)
    {
        var command = new NpgsqlCommand(sql, connection, transaction);
        command.Parameters.AddWithValue("tenant", tenant);
        command.Parameters.AddWithValue("outlet", outlet);
        return command;
    }
}
