using HospitalityOS.Application.Abstractions.Channels;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Channels;
using HospitalityOS.Domain.Constants;
using Microsoft.Extensions.Configuration;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

/// <summary>
/// Channel queue for Swiggy and Zomato. Incoming orders are stored first. Staff map any unmapped
/// lines, then accept (delivery visit + kitchen) or reject. Ready-for-pickup syncs through the adapter.
/// </summary>
public sealed class ChannelOrderRepository(
    IConfiguration configuration,
    ILiveDiningRepository dining,
    IDiningTicketRepository tickets,
    IChannelAdapter adapter) : IChannelOrderRepository
{
    public async Task<ChannelOrderListResult> ListAsync(Guid tenant, Guid outlet, Guid actor, CancellationToken ct)
    {
        try
        {
            await using var c = Connect(); await c.OpenAsync(ct); await using var tx = await c.BeginTransactionAsync(ct);
            await LiveDiningRepository.Authorize(c, tx, tenant, outlet, actor, Permissions.OrdersRead, ct);
            var orders = await ReadOrdersAsync(c, tx, tenant, outlet, null, ct);
            await tx.CommitAsync(ct);
            return new(200, new ChannelOrderList(orders, SimulatedFeed: true));
        }
        catch (LiveDiningAccessException) { return new(403, Error: "You don't have access to this outlet's orders."); }
        catch (PostgresException ex) when (MissingSchema(ex)) { return new(503, Error: "Aggregator orders need a database update."); }
    }

    public async Task<ChannelOrderResult> ReceiveAsync(Guid tenant, Guid outlet, Guid actor, IncomingChannelOrder incoming, CancellationToken ct)
    {
        if (NormalizeIncoming(incoming) is not { } order)
            return new(400, Error: "Enter a Swiggy or Zomato order with a customer, address and at least one item.", Code: "invalid_order");
        try
        {
            await using var c = Connect(); await c.OpenAsync(ct); await using var tx = await c.BeginTransactionAsync(ct);
            await LiveDiningRepository.AuthorizeAll(c, tx, tenant, outlet, actor, [Permissions.OrdersCreate, Permissions.OrdersRead], ct);
            var menu = await LoadMenuAsync(c, tx, tenant, ct);
            var maps = await LoadMapsAsync(c, tx, tenant, outlet, order.Channel, ct);
            var id = Guid.NewGuid();
            await using (var insert = Cmd(c, tx, """
                INSERT INTO public.restaurant_channel_orders(id,tenant_id,outlet_id,channel,external_order_id,status,adapter,customer_name,customer_phone,delivery_address)
                VALUES(@id,@tenant,@outlet,@channel,@external,'received',@adapter,@name,@phone,@address)
                """, tenant, outlet))
            {
                insert.Parameters.AddWithValue("id", id);
                insert.Parameters.AddWithValue("channel", order.Channel);
                insert.Parameters.AddWithValue("external", order.ExternalOrderId);
                insert.Parameters.AddWithValue("adapter", adapter.AdapterName);
                insert.Parameters.AddWithValue("name", order.CustomerName);
                insert.Parameters.AddWithValue("phone", order.CustomerPhone);
                insert.Parameters.AddWithValue("address", order.DeliveryAddress);
                await insert.ExecuteNonQueryAsync(ct);
            }
            foreach (var line in order.Items)
            {
                maps.TryGetValue(line.Name.Trim().ToLowerInvariant(), out var saved);
                var menuItemId = ChannelItemMapper.Match(line.Name, line.Code, menu, saved == Guid.Empty ? null : saved);
                await using var item = Cmd(c, tx, """
                    INSERT INTO public.restaurant_channel_order_items(channel_order_id,tenant_id,outlet_id,external_name,external_code,quantity,unit_price,menu_item_id,mapped)
                    VALUES(@order,@tenant,@outlet,@name,@code,@qty,@price,@menu,@mapped)
                    """, tenant, outlet);
                item.Parameters.AddWithValue("order", id);
                item.Parameters.AddWithValue("name", line.Name.Trim());
                item.Parameters.AddWithValue("code", (object?)line.Code?.Trim() ?? DBNull.Value);
                item.Parameters.AddWithValue("qty", line.Quantity);
                item.Parameters.AddWithValue("price", line.UnitPrice);
                item.Parameters.AddWithValue("menu", (object?)menuItemId ?? DBNull.Value);
                item.Parameters.AddWithValue("mapped", menuItemId is not null);
                await item.ExecuteNonQueryAsync(ct);
            }
            var stored = (await ReadOrdersAsync(c, tx, tenant, outlet, id, ct)).Single();
            await tx.CommitAsync(ct);
            return new(201, stored);
        }
        catch (LiveDiningAccessException) { return new(403, Error: "You don't have access to receive aggregator orders."); }
        catch (PostgresException ex) when (ex.SqlState == PostgresErrorCodes.UniqueViolation)
        { return new(409, Error: "This aggregator order is already in the queue.", Code: "duplicate_order"); }
        catch (PostgresException ex) when (MissingSchema(ex)) { return new(503, Error: "Aggregator orders need a database update."); }
    }

    public async Task<ChannelOrderResult> SimulateAsync(Guid tenant, Guid outlet, Guid actor, string channel, bool includeUnmapped, CancellationToken ct)
    {
        channel = channel.Trim().ToLowerInvariant();
        if (channel is not ("swiggy" or "zomato"))
            return new(400, Error: "Choose Swiggy or Zomato for the sample order.", Code: "invalid_channel");
        try
        {
            await using var c = Connect(); await c.OpenAsync(ct); await using var tx = await c.BeginTransactionAsync(ct);
            await LiveDiningRepository.Authorize(c, tx, tenant, outlet, actor, Permissions.OrdersCreate, ct);
            var menu = await LoadMenuAsync(c, tx, tenant, ct);
            await tx.CommitAsync(ct);
            var dish = menu.FirstOrDefault();
            var items = new List<IncomingChannelItem>();
            if (dish is not null)
                items.Add(new(dish.Name, dish.ShortCode, 1, 0));
            if (includeUnmapped || dish is null)
                items.Add(new("Chef special", null, 1, 180));
            var prefix = channel == "swiggy" ? "SW" : "ZO";
            var incoming = new IncomingChannelOrder(channel, prefix + "-" + Guid.NewGuid().ToString("N")[..8].ToUpperInvariant(),
                channel == "swiggy" ? "Riya Shah" : "Aman Gupta",
                "9876500102", "12 MG Road, Jaipur", items);
            return await ReceiveAsync(tenant, outlet, actor, incoming, ct);
        }
        catch (LiveDiningAccessException) { return new(403, Error: "You don't have access to receive aggregator orders."); }
        catch (PostgresException ex) when (MissingSchema(ex)) { return new(503, Error: "Aggregator orders need a database update."); }
    }

    public async Task<ChannelOrderResult> MapItemAsync(Guid tenant, Guid outlet, Guid actor, Guid orderId, Guid itemId, Guid menuItemId, CancellationToken ct)
    {
        if (orderId == Guid.Empty || itemId == Guid.Empty || menuItemId == Guid.Empty)
            return new(400, Error: "Choose a menu dish for the unmapped item.", Code: "invalid_map");
        try
        {
            await using var c = Connect(); await c.OpenAsync(ct); await using var tx = await c.BeginTransactionAsync(ct);
            await LiveDiningRepository.AuthorizeAll(c, tx, tenant, outlet, actor, [Permissions.OrdersCreate, Permissions.MenuRead], ct);
            await using (var dish = Cmd(c, tx, "SELECT 1 FROM public.menu_items WHERE id=@menu AND tenant_id=@tenant AND archived_at IS NULL", tenant, outlet))
            {
                dish.Parameters.AddWithValue("menu", menuItemId);
                if (await dish.ExecuteScalarAsync(ct) is null) return new(404, Error: "That menu dish was not found.");
            }
            string? channel = null, externalName = null;
            await using (var line = Cmd(c, tx, """
                SELECT o.channel, i.external_name, o.status
                FROM public.restaurant_channel_order_items i
                JOIN public.restaurant_channel_orders o ON o.id=i.channel_order_id AND o.tenant_id=i.tenant_id AND o.outlet_id=i.outlet_id
                WHERE i.id=@item AND i.channel_order_id=@order AND i.tenant_id=@tenant AND i.outlet_id=@outlet
                FOR UPDATE OF i, o
                """, tenant, outlet))
            {
                line.Parameters.AddWithValue("item", itemId);
                line.Parameters.AddWithValue("order", orderId);
                await using var rd = await line.ExecuteReaderAsync(ct);
                if (!await rd.ReadAsync(ct)) return new(404, Error: "That aggregator item was not found.");
                if (rd.GetString(2) != "received") return new(409, Error: "Only a waiting aggregator order can be mapped.", Code: "not_waiting");
                channel = rd.GetString(0);
                externalName = rd.GetString(1);
            }
            await using (var update = Cmd(c, tx, """
                UPDATE public.restaurant_channel_order_items
                SET menu_item_id=@menu, mapped=true
                WHERE id=@item AND channel_order_id=@order AND tenant_id=@tenant AND outlet_id=@outlet
                """, tenant, outlet))
            {
                update.Parameters.AddWithValue("menu", menuItemId);
                update.Parameters.AddWithValue("item", itemId);
                update.Parameters.AddWithValue("order", orderId);
                await update.ExecuteNonQueryAsync(ct);
            }
            await using (var save = Cmd(c, tx, """
                INSERT INTO public.restaurant_channel_item_maps(tenant_id,outlet_id,channel,external_name,menu_item_id)
                VALUES(@tenant,@outlet,@channel,@name,@menu)
                ON CONFLICT (tenant_id,outlet_id,channel,external_name) DO UPDATE SET menu_item_id=EXCLUDED.menu_item_id
                """, tenant, outlet))
            {
                save.Parameters.AddWithValue("channel", channel!);
                save.Parameters.AddWithValue("name", externalName!);
                save.Parameters.AddWithValue("menu", menuItemId);
                await save.ExecuteNonQueryAsync(ct);
            }
            var stored = (await ReadOrdersAsync(c, tx, tenant, outlet, orderId, ct)).Single();
            await tx.CommitAsync(ct);
            return new(200, stored);
        }
        catch (LiveDiningAccessException) { return new(403, Error: "You don't have access to map aggregator items."); }
        catch (PostgresException ex) when (MissingSchema(ex)) { return new(503, Error: "Aggregator orders need a database update."); }
    }

    public async Task<ChannelOrderResult> AcceptAsync(Guid tenant, Guid outlet, Guid actor, Guid orderId, CancellationToken ct)
    {
        try
        {
            ChannelOrderDto current;
            await using (var c = Connect())
            {
                await c.OpenAsync(ct); await using var tx = await c.BeginTransactionAsync(ct);
                await LiveDiningRepository.AuthorizeAll(c, tx, tenant, outlet, actor, [Permissions.OrdersCreate, Permissions.KotCreate], ct);
                var found = await ReadOrdersAsync(c, tx, tenant, outlet, orderId, ct);
                if (found.Count == 0) return new(404, Error: "That aggregator order was not found.");
                current = found[0];
                if (current.Status == "accepted" && current.SessionId is not null)
                {
                    await tx.CommitAsync(ct);
                    return new(200, current);
                }
                if (current.Status != "received") return new(409, Error: "Only a waiting aggregator order can be accepted.", Code: "not_waiting");
                if (current.UnmappedCount > 0) return new(409, Error: "Map every aggregator item to a menu dish before accepting.", Code: "unmapped_items");
                await tx.CommitAsync(ct);
            }

            var opened = await dining.OpenChannelDeliveryAsync(tenant, outlet, actor, orderId,
                new DiningCustomerInput(current.CustomerPhone, current.CustomerName), current.DeliveryAddress, ct);
            if (opened.StatusCode != 200 || opened.Delivery is null)
                return new(opened.StatusCode, Error: opened.Error ?? "The delivery visit could not be opened.");

            var lines = current.Items.Select(item => new SendRoundLine(item.Id, item.MenuItemId!.Value, null, [], item.Quantity, null)).ToArray();
            var sent = await tickets.SendRoundAsync(tenant, outlet, actor, opened.Delivery.SessionId,
                new SendRoundRequest(orderId, lines, null, false), ct);
            if (sent.StatusCode is not (200 or 201))
                return new(sent.StatusCode, Error: sent.Error ?? "The accepted order could not be sent to the kitchen.", Code: sent.Code);

            await using (var c = Connect())
            {
                await c.OpenAsync(ct); await using var tx = await c.BeginTransactionAsync(ct);
                await using (var stamp = Cmd(c, tx, """
                    UPDATE public.dining_sessions
                    SET channel=@channel, external_order_id=@external, channel_status='accepted'
                    WHERE id=@session AND tenant_id=@tenant AND outlet_id=@outlet
                    """, tenant, outlet))
                {
                    stamp.Parameters.AddWithValue("channel", current.Channel);
                    stamp.Parameters.AddWithValue("external", current.ExternalOrderId);
                    stamp.Parameters.AddWithValue("session", opened.Delivery.SessionId);
                    await stamp.ExecuteNonQueryAsync(ct);
                }
                await using (var update = Cmd(c, tx, """
                    UPDATE public.restaurant_channel_orders
                    SET status='accepted', session_id=@session, accepted_at=now()
                    WHERE id=@order AND tenant_id=@tenant AND outlet_id=@outlet AND status='received'
                    """, tenant, outlet))
                {
                    update.Parameters.AddWithValue("session", opened.Delivery.SessionId);
                    update.Parameters.AddWithValue("order", orderId);
                    await update.ExecuteNonQueryAsync(ct);
                }
                var stored = (await ReadOrdersAsync(c, tx, tenant, outlet, orderId, ct)).Single();
                await tx.CommitAsync(ct);
                await adapter.SyncAsync(tenant, outlet, orderId, "accept", ct);
                return new(200, stored);
            }
        }
        catch (LiveDiningAccessException) { return new(403, Error: "You don't have access to accept aggregator orders."); }
        catch (PostgresException ex) when (MissingSchema(ex)) { return new(503, Error: "Aggregator orders need a database update."); }
    }

    public async Task<ChannelOrderResult> RejectAsync(Guid tenant, Guid outlet, Guid actor, Guid orderId, string? reason, CancellationToken ct)
    {
        var note = string.IsNullOrWhiteSpace(reason) ? "Rejected by staff" : reason.Trim();
        if (note.Length > 300) return new(400, Error: "The reject reason can be at most 300 characters.");
        try
        {
            await using var c = Connect(); await c.OpenAsync(ct); await using var tx = await c.BeginNamedTransactionAsync(ct);
            await LiveDiningRepository.Authorize(c, tx, tenant, outlet, actor, Permissions.OrdersCreate, ct);
            await using (var update = Cmd(c, tx, """
                UPDATE public.restaurant_channel_orders
                SET status='rejected', rejected_at=now(), reject_reason=@reason
                WHERE id=@order AND tenant_id=@tenant AND outlet_id=@outlet AND status='received'
                """, tenant, outlet))
            {
                update.Parameters.AddWithValue("reason", note);
                update.Parameters.AddWithValue("order", orderId);
                if (await update.ExecuteNonQueryAsync(ct) != 1)
                    return new(409, Error: "Only a waiting aggregator order can be rejected.", Code: "not_waiting");
            }
            var stored = (await ReadOrdersAsync(c, tx, tenant, outlet, orderId, ct)).Single();
            await tx.CommitAsync(ct);
            await adapter.SyncAsync(tenant, outlet, orderId, "reject", ct);
            return new(200, stored);
        }
        catch (LiveDiningAccessException) { return new(403, Error: "You don't have access to reject aggregator orders."); }
        catch (PostgresException ex) when (MissingSchema(ex)) { return new(503, Error: "Aggregator orders need a database update."); }
    }

    public async Task<ChannelOrderResult> ReadyAsync(Guid tenant, Guid outlet, Guid actor, Guid orderId, CancellationToken ct)
    {
        try
        {
            await using var c = Connect(); await c.OpenAsync(ct); await using var tx = await c.BeginTransactionAsync(ct);
            await LiveDiningRepository.Authorize(c, tx, tenant, outlet, actor, Permissions.OrdersCreate, ct);
            await using (var update = Cmd(c, tx, """
                UPDATE public.restaurant_channel_orders
                SET status='ready_for_pickup', ready_at=now()
                WHERE id=@order AND tenant_id=@tenant AND outlet_id=@outlet AND status='accepted'
                """, tenant, outlet))
            {
                update.Parameters.AddWithValue("order", orderId);
                if (await update.ExecuteNonQueryAsync(ct) != 1)
                    return new(409, Error: "Accept the aggregator order before marking it ready for pickup.", Code: "not_accepted");
            }
            await using (var stamp = Cmd(c, tx, """
                UPDATE public.dining_sessions SET channel_status='ready_for_pickup'
                WHERE tenant_id=@tenant AND outlet_id=@outlet AND id=(
                  SELECT session_id FROM public.restaurant_channel_orders WHERE id=@order AND tenant_id=@tenant AND outlet_id=@outlet)
                """, tenant, outlet))
            {
                stamp.Parameters.AddWithValue("order", orderId);
                await stamp.ExecuteNonQueryAsync(ct);
            }
            var stored = (await ReadOrdersAsync(c, tx, tenant, outlet, orderId, ct)).Single();
            await tx.CommitAsync(ct);
            await adapter.SyncAsync(tenant, outlet, orderId, "ready_for_pickup", ct);
            return new(200, stored);
        }
        catch (LiveDiningAccessException) { return new(403, Error: "You don't have access to update aggregator orders."); }
        catch (PostgresException ex) when (MissingSchema(ex)) { return new(503, Error: "Aggregator orders need a database update."); }
    }

    private NpgsqlConnection Connect() => new(configuration.GetConnectionString("DefaultConnection")
        ?? throw new InvalidOperationException("Missing database connection"));

    private static bool MissingSchema(PostgresException ex) =>
        ex.SqlState is PostgresErrorCodes.UndefinedTable or PostgresErrorCodes.UndefinedColumn;

    private static IncomingChannelOrder? NormalizeIncoming(IncomingChannelOrder incoming)
    {
        var channel = incoming.Channel?.Trim().ToLowerInvariant();
        var external = incoming.ExternalOrderId?.Trim();
        var name = incoming.CustomerName?.Trim();
        var phone = incoming.CustomerPhone?.Trim();
        var address = LiveDiningRepository.NormalizeDeliveryAddress(incoming.DeliveryAddress);
        if (channel is not ("swiggy" or "zomato") || string.IsNullOrEmpty(external) || external.Length > 80) return null;
        if (string.IsNullOrEmpty(name) || name.Length > 120 || string.IsNullOrEmpty(phone) || phone.Length is < 8 or > 20) return null;
        if (address is null || incoming.Items is null || incoming.Items.Count is 0 or > 50) return null;
        var items = new List<IncomingChannelItem>();
        foreach (var item in incoming.Items)
        {
            var itemName = item.Name?.Trim();
            if (string.IsNullOrEmpty(itemName) || itemName.Length > 200 || item.Quantity is < 1 or > 99) return null;
            if (item.UnitPrice < 0 || decimal.Round(item.UnitPrice, 2) != item.UnitPrice) return null;
            items.Add(new(itemName, string.IsNullOrWhiteSpace(item.Code) ? null : item.Code.Trim(), item.Quantity, item.UnitPrice));
        }
        return new(channel, external, name, phone, address, items);
    }

    private static NpgsqlCommand Cmd(NpgsqlConnection c, NpgsqlTransaction tx, string sql, Guid tenant, Guid outlet)
    {
        var cmd = new NpgsqlCommand(sql, c, tx);
        cmd.Parameters.AddWithValue("tenant", tenant);
        cmd.Parameters.AddWithValue("outlet", outlet);
        return cmd;
    }

    private static async Task<List<ChannelMenuDish>> LoadMenuAsync(NpgsqlConnection c, NpgsqlTransaction tx, Guid tenant, CancellationToken ct)
    {
        var menu = new List<ChannelMenuDish>();
        await using var cmd = new NpgsqlCommand("""
            SELECT id, name, short_code FROM public.menu_items
            WHERE tenant_id=@tenant AND archived_at IS NULL AND is_available
            """, c, tx);
        cmd.Parameters.AddWithValue("tenant", tenant);
        await using var rd = await cmd.ExecuteReaderAsync(ct);
        while (await rd.ReadAsync(ct))
            menu.Add(new(rd.GetGuid(0), rd.GetString(1), rd.IsDBNull(2) ? null : rd.GetString(2)));
        return menu;
    }

    private static async Task<Dictionary<string, Guid>> LoadMapsAsync(NpgsqlConnection c, NpgsqlTransaction tx, Guid tenant, Guid outlet, string channel, CancellationToken ct)
    {
        var maps = new Dictionary<string, Guid>(StringComparer.OrdinalIgnoreCase);
        await using var cmd = Cmd(c, tx, """
            SELECT external_name, menu_item_id FROM public.restaurant_channel_item_maps
            WHERE tenant_id=@tenant AND outlet_id=@outlet AND channel=@channel
            """, tenant, outlet);
        cmd.Parameters.AddWithValue("channel", channel);
        await using var rd = await cmd.ExecuteReaderAsync(ct);
        while (await rd.ReadAsync(ct))
            maps[rd.GetString(0).Trim().ToLowerInvariant()] = rd.GetGuid(1);
        return maps;
    }

    private static async Task<List<ChannelOrderDto>> ReadOrdersAsync(NpgsqlConnection c, NpgsqlTransaction tx, Guid tenant, Guid outlet, Guid? orderId, CancellationToken ct)
    {
        var orders = new List<ChannelOrderDto>();
        var sql = orderId is null
            ? """
            SELECT id, channel, external_order_id, status, adapter, session_id, customer_name, customer_phone, delivery_address, received_at
            FROM public.restaurant_channel_orders
            WHERE tenant_id=@tenant AND outlet_id=@outlet
              AND status IN ('received','accepted','ready_for_pickup')
            ORDER BY received_at DESC
            LIMIT 100
            """
            : """
            SELECT id, channel, external_order_id, status, adapter, session_id, customer_name, customer_phone, delivery_address, received_at
            FROM public.restaurant_channel_orders
            WHERE tenant_id=@tenant AND outlet_id=@outlet AND id=@order
            """;
        await using (var cmd = Cmd(c, tx, sql, tenant, outlet))
        {
            if (orderId is Guid id) cmd.Parameters.AddWithValue("order", id);
            await using var rd = await cmd.ExecuteReaderAsync(ct);
            while (await rd.ReadAsync(ct))
            {
                orders.Add(new(rd.GetGuid(0), rd.GetString(1), rd.GetString(2), rd.GetString(3), rd.GetString(4),
                    rd.IsDBNull(5) ? null : rd.GetGuid(5), rd.GetString(6), rd.GetString(7), rd.GetString(8),
                    rd.GetFieldValue<DateTimeOffset>(9), 0, []));
            }
        }
        if (orders.Count == 0) return orders;
        var items = new Dictionary<Guid, List<ChannelOrderItemDto>>();
        await using (var cmd = Cmd(c, tx, """
            SELECT i.channel_order_id, i.id, i.external_name, i.external_code, i.quantity, i.unit_price, i.menu_item_id, mi.name, i.mapped
            FROM public.restaurant_channel_order_items i
            LEFT JOIN public.menu_items mi ON mi.id=i.menu_item_id AND mi.tenant_id=i.tenant_id
            WHERE i.tenant_id=@tenant AND i.outlet_id=@outlet AND i.channel_order_id = ANY(@ids)
            ORDER BY i.external_name, i.id
            """, tenant, outlet))
        {
            cmd.Parameters.AddWithValue("ids", orders.Select(o => o.Id).ToArray());
            await using var rd = await cmd.ExecuteReaderAsync(ct);
            while (await rd.ReadAsync(ct))
            {
                var order = rd.GetGuid(0);
                if (!items.TryGetValue(order, out var list)) items[order] = list = [];
                list.Add(new(rd.GetGuid(1), rd.GetString(2), rd.IsDBNull(3) ? null : rd.GetString(3), rd.GetInt32(4),
                    rd.GetDecimal(5), rd.IsDBNull(6) ? null : rd.GetGuid(6), rd.IsDBNull(7) ? null : rd.GetString(7), rd.GetBoolean(8)));
            }
        }
        return orders.Select(order =>
        {
            var lines = items.GetValueOrDefault(order.Id) ?? [];
            return order with { UnmappedCount = lines.Count(l => !l.Mapped), Items = lines };
        }).ToList();
    }
}
