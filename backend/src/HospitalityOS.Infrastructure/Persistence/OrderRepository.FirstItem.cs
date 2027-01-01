using System.Security.Cryptography;
using System.Text.Json;
using System.Globalization;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed partial class OrderRepository
{
    public Task<OrderDataResult> AddFirstItemAsync(Guid tenant, Guid outlet, Guid actor, Guid session, FirstOrderItem request, CancellationToken ct)
    {
        var options = request.ModifierOptionIds ?? [];
        if (session == Guid.Empty || request.OperationId == Guid.Empty || request.ItemId == Guid.Empty ||
            request.MenuItemId == Guid.Empty || request.VariantId == Guid.Empty || !OrderModifierRules.ValidIds(options) ||
            !OrderItemRules.Valid(request.Quantity, request.Notes) || request.ExpectedLineTotal is not decimal expected ||
            expected < 0 || decimal.Round(expected, 2) != expected)
            return Task.FromResult(new OrderDataResult(400, Error: "Invalid first item request."));

        return Data(tenant, outlet, actor, true, async (connection, tx) =>
        {
            await LiveDiningRepository.Authorize(connection, tx, tenant, outlet, actor, Permissions.OrdersRead, ct);
            NpgsqlCommand SessionSql(string sql)
            {
                var command = Scoped(connection, tx, tenant, outlet, sql);
                command.Parameters.AddWithValue("session", session);
                command.Parameters.AddWithValue("actor", actor);
                command.Parameters.AddWithValue("operation", request.OperationId);
                return command;
            }

            var fingerprint = FirstItemFingerprint(session, request, options);
            if (fingerprint is null) return new(503, Error: "First item recovery is unavailable.");

            bool replayCreatedDraft = false;
            FirstOrderItemReceipt? receipt = null;
            await using (var replay = SessionSql("""
                SELECT order_id,item_id,order_version,created_draft,request_fingerprint
                FROM public.restaurant_order_first_item_receipts
                WHERE tenant_id=@tenant AND outlet_id=@outlet AND actor_id=@actor AND operation_id=@operation
                """))
            await using (var reader = await replay.ExecuteReaderAsync(ct))
            {
                if (await reader.ReadAsync(ct))
                {
                    if (!CryptographicOperations.FixedTimeEquals(fingerprint, reader.GetFieldValue<byte[]>(4)))
                        return new(409, Error: "First item operation payload changed.", ConflictCode: "first_item_payload_changed");
                    receipt = new(reader.GetGuid(0), reader.GetGuid(1), reader.GetInt64(2));
                    replayCreatedDraft = reader.GetBoolean(3);
                }
            }
            if (receipt is not null)
            {
                if (replayCreatedDraft) await LiveDiningRepository.Authorize(connection, tx, tenant, outlet, actor, Permissions.OrdersCreate, ct);
                return new(200, receipt, Replayed: true);
            }

            await using (var active = SessionSql("""
                SELECT billing_mode FROM public.dining_sessions
                WHERE id=@session AND tenant_id=@tenant AND outlet_id=@outlet AND closed_at IS NULL FOR UPDATE
                """))
            {
                if (await active.ExecuteScalarAsync(ct) as string != "session")
                    return new(409, Error: "An active consolidated visit is required.", ConflictCode: "visit_unavailable");
            }
            await using (var issued = SessionSql("""
                SELECT EXISTS(SELECT FROM public.restaurant_bills WHERE tenant_id=@tenant AND outlet_id=@outlet AND session_id=@session AND superseded_at IS NULL)
                """))
            {
                if (await issued.ExecuteScalarAsync(ct) is true)
                    return new(409, Error: "This visit already has an invoice.", ConflictCode: "session_billed");
            }

            var drafts = new List<(Guid Id, long Version)>(2);
            await using (var find = SessionSql("""
                SELECT id,version FROM public.restaurant_orders
                WHERE session_id=@session AND tenant_id=@tenant AND outlet_id=@outlet AND status='draft'
                ORDER BY id LIMIT 2 FOR UPDATE
                """))
            await using (var reader = await find.ExecuteReaderAsync(ct))
                while (await reader.ReadAsync(ct)) drafts.Add((reader.GetGuid(0), reader.GetInt64(1)));
            if (drafts.Count > 1)
                return new(409, Error: "More than one draft is open. Select the draft to continue.", ConflictCode: "draft_ambiguous");

            var createsDraft = drafts.Count == 0;
            var (orderId, version) = createsDraft ? (Guid.NewGuid(), 0L) : drafts[0];
            if (createsDraft)
            {
                await LiveDiningRepository.Authorize(connection, tx, tenant, outlet, actor, Permissions.OrdersCreate, ct);
                var conflict = await CheckNewRoundAsync(SessionSql, session, true, ct);
                if (conflict is not null) return new(conflict.StatusCode, Error: conflict.Error, ConflictCode: conflict.ConflictCode);
                await using var create = SessionSql("""
                    WITH opened AS (
                        INSERT INTO public.restaurant_orders(id,tenant_id,outlet_id,session_id,created_by,created_at,updated_at)
                        VALUES(@order,@tenant,@outlet,@session,@actor,statement_timestamp(),statement_timestamp())
                        RETURNING created_at
                    )
                    INSERT INTO public.restaurant_order_events(order_id,tenant_id,outlet_id,version,event_type,actor_id,occurred_at)
                    SELECT @order,@tenant,@outlet,0,'created',@actor,created_at FROM opened;
                    """);
                create.Parameters.AddWithValue("order", orderId);
                await create.ExecuteNonQueryAsync(ct);
                await SetOrderTypeAsync(SessionSql, session, ct);
            }

            var result = await ChangeItemInTransactionAsync(connection, tx, tenant, outlet, actor, orderId,
                request.ItemId, request.MenuItemId, version, request.Quantity, request.Notes, OrderItemAction.Add,
                ct, request.VariantId, options, request.ExpectedLineTotal);
            if (result.StatusCode != 200) return result;

            await using var save = SessionSql("""
                INSERT INTO public.restaurant_order_first_item_receipts
                (tenant_id,outlet_id,actor_id,operation_id,session_id,order_id,item_id,order_version,created_draft,request_fingerprint)
                VALUES(@tenant,@outlet,@actor,@operation,@session,@order,@item,@version,@created,@fingerprint)
                """);
            save.Parameters.AddWithValue("order", orderId);
            save.Parameters.AddWithValue("item", request.ItemId);
            save.Parameters.AddWithValue("version", version + 1);
            save.Parameters.AddWithValue("created", createsDraft);
            save.Parameters.AddWithValue("fingerprint", fingerprint);
            await save.ExecuteNonQueryAsync(ct);
            return new(200, new FirstOrderItemReceipt(orderId, request.ItemId, version + 1));
        }, ct);
    }

    private byte[]? FirstItemFingerprint(Guid session, FirstOrderItem request, Guid[] options)
    {
        byte[] key;
        try { key = Convert.FromBase64String(configuration["WaiterOpening:FingerprintKey"] ?? ""); }
        catch (FormatException) { return null; }
        try
        {
            if (key.Length < 32) return null;
            var payload = JsonSerializer.SerializeToUtf8Bytes(new object?[]
            {
                "first-order-item-v1", session, request.ItemId, request.MenuItemId, request.Quantity, request.Notes,
                request.VariantId, options.Order().ToArray(), request.ExpectedLineTotal?.ToString("F2", CultureInfo.InvariantCulture)
            });
            try { return HMACSHA256.HashData(key, payload); }
            finally { CryptographicOperations.ZeroMemory(payload); }
        }
        finally { CryptographicOperations.ZeroMemory(key); }
    }
}
