using HospitalityOS.Application.Abstractions.Inventory;
using HospitalityOS.Application.DTOs.Inventory;
using HospitalityOS.Domain.Constants;
using Npgsql;
using NpgsqlTypes;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed class InventoryRepository : IInventoryRepository
{
    private readonly IDbConnectionFactory _connectionFactory;

    public InventoryRepository(IDbConnectionFactory connectionFactory)
    {
        _connectionFactory = connectionFactory;
    }

    public async Task<IReadOnlyList<InventorySupplierDto>> GetSuppliersAsync(
        Guid tenantId,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            SELECT id, tenant_id, name, contact_name, phone, email, gst_number, is_active, created_at, updated_at
            FROM public.inventory_suppliers
            WHERE tenant_id = @tenantId
            ORDER BY name ASC;
            """;

        var list = new List<InventorySupplierDto>();
        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var cmd = new NpgsqlCommand(sql, connection);
        cmd.Parameters.AddWithValue("tenantId", tenantId);

        await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
        {
            list.Add(ReadSupplier(reader));
        }
        return list;
    }

    public async Task<InventorySupplierDto?> GetSupplierByIdAsync(
        Guid tenantId,
        Guid supplierId,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            SELECT id, tenant_id, name, contact_name, phone, email, gst_number, is_active, created_at, updated_at
            FROM public.inventory_suppliers
            WHERE tenant_id = @tenantId AND id = @supplierId
            LIMIT 1;
            """;

        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var cmd = new NpgsqlCommand(sql, connection);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.AddWithValue("supplierId", supplierId);

        await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
        return await reader.ReadAsync(cancellationToken) ? ReadSupplier(reader) : null;
    }

    public async Task<bool> SupplierNameExistsAsync(
        Guid tenantId,
        string name,
        Guid? excludeId = null,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            SELECT EXISTS (
                SELECT 1
                FROM public.inventory_suppliers
                WHERE tenant_id = @tenantId
                  AND lower(name) = lower(@name)
                  AND (@excludeId IS NULL OR id <> @excludeId)
            );
            """;

        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var cmd = new NpgsqlCommand(sql, connection);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.AddWithValue("name", name);
        cmd.Parameters.Add(new NpgsqlParameter("excludeId", NpgsqlDbType.Uuid) { Value = (object?)excludeId ?? DBNull.Value });
        return await cmd.ExecuteScalarAsync(cancellationToken) is true;
    }

    public async Task<InventorySupplierDto> CreateSupplierAsync(
        Guid tenantId,
        UpsertInventorySupplierRequest request,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            INSERT INTO public.inventory_suppliers (tenant_id, name, contact_name, phone, email, gst_number, is_active)
            VALUES (@tenantId, @name, @contactName, @phone, @email, @gstNumber, @isActive)
            RETURNING id, tenant_id, name, contact_name, phone, email, gst_number, is_active, created_at, updated_at;
            """;

        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var cmd = new NpgsqlCommand(sql, connection);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        BindSupplierParams(cmd, request);

        await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
        if (!await reader.ReadAsync(cancellationToken))
        {
            throw new InvalidOperationException("Failed to read created inventory supplier row.");
        }
        return ReadSupplier(reader);
    }

    public async Task<InventorySupplierDto?> UpdateSupplierAsync(
        Guid tenantId,
        Guid supplierId,
        UpsertInventorySupplierRequest request,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            UPDATE public.inventory_suppliers
            SET name = @name,
                contact_name = @contactName,
                phone = @phone,
                email = @email,
                gst_number = @gstNumber,
                is_active = @isActive,
                updated_at = now()
            WHERE id = @supplierId AND tenant_id = @tenantId
            RETURNING id, tenant_id, name, contact_name, phone, email, gst_number, is_active, created_at, updated_at;
            """;

        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var cmd = new NpgsqlCommand(sql, connection);
        cmd.Parameters.AddWithValue("supplierId", supplierId);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        BindSupplierParams(cmd, request);

        await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
        return await reader.ReadAsync(cancellationToken) ? ReadSupplier(reader) : null;
    }

    public async Task<IReadOnlyList<InventoryItemDto>> GetItemsAsync(
        Guid tenantId,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            SELECT
                i.id, i.tenant_id, i.name, i.sku, i.store_category, i.base_unit,
                i.default_supplier_id, s.name AS supplier_name, i.is_active, i.created_at, i.updated_at
            FROM public.inventory_items i
            LEFT JOIN public.inventory_suppliers s ON s.id = i.default_supplier_id
            WHERE i.tenant_id = @tenantId
            ORDER BY i.store_category ASC, i.name ASC;
            """;

        var list = new List<InventoryItemDto>();
        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var cmd = new NpgsqlCommand(sql, connection);
        cmd.Parameters.AddWithValue("tenantId", tenantId);

        await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
        {
            list.Add(ReadItem(reader));
        }
        return list;
    }

    public async Task<InventoryItemDto?> GetItemByIdAsync(
        Guid tenantId,
        Guid itemId,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            SELECT
                i.id, i.tenant_id, i.name, i.sku, i.store_category, i.base_unit,
                i.default_supplier_id, s.name AS supplier_name, i.is_active, i.created_at, i.updated_at
            FROM public.inventory_items i
            LEFT JOIN public.inventory_suppliers s ON s.id = i.default_supplier_id
            WHERE i.tenant_id = @tenantId AND i.id = @itemId
            LIMIT 1;
            """;

        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var cmd = new NpgsqlCommand(sql, connection);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.AddWithValue("itemId", itemId);

        await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
        return await reader.ReadAsync(cancellationToken) ? ReadItem(reader) : null;
    }

    public async Task<bool> SkuExistsAsync(
        Guid tenantId,
        string sku,
        Guid? excludeId = null,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            SELECT EXISTS (
                SELECT 1
                FROM public.inventory_items
                WHERE tenant_id = @tenantId
                  AND sku IS NOT NULL
                  AND lower(sku) = lower(@sku)
                  AND (@excludeId IS NULL OR id <> @excludeId)
            );
            """;

        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var cmd = new NpgsqlCommand(sql, connection);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.AddWithValue("sku", sku);
        cmd.Parameters.Add(new NpgsqlParameter("excludeId", NpgsqlDbType.Uuid) { Value = (object?)excludeId ?? DBNull.Value });
        return await cmd.ExecuteScalarAsync(cancellationToken) is true;
    }

    public async Task<InventoryItemDto> CreateItemAsync(
        Guid tenantId,
        UpsertInventoryItemRequest request,
        Guid? initialOutletId = null,
        CancellationToken cancellationToken = default)
    {
        const string insertSql = """
            INSERT INTO public.inventory_items (tenant_id, name, sku, store_category, base_unit, default_supplier_id, is_active)
            VALUES (@tenantId, @name, @sku, @storeCategory, @baseUnit, @defaultSupplierId, @isActive)
            RETURNING id;
            """;

        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var tx = await connection.BeginTransactionAsync(cancellationToken);

        Guid itemId;
        await using (var cmd = new NpgsqlCommand(insertSql, connection, tx))
        {
            cmd.Parameters.AddWithValue("tenantId", tenantId);
            BindItemParams(cmd, request);
            itemId = (Guid)(await cmd.ExecuteScalarAsync(cancellationToken))!;
        }

        if (initialOutletId is Guid outletId &&
            (request.InitialParLevel is > 0 || request.InitialReorderPoint is > 0))
        {
            const string parSql = """
                INSERT INTO public.outlet_inventory_balances (
                    tenant_id, outlet_id, inventory_item_id, quantity_on_hand, par_level, reorder_point)
                VALUES (
                    @tenantId, @outletId, @itemId, 0, @parLevel, @reorderPoint)
                ON CONFLICT (outlet_id, inventory_item_id) DO UPDATE SET
                    par_level = EXCLUDED.par_level,
                    reorder_point = EXCLUDED.reorder_point,
                    version = public.outlet_inventory_balances.version + 1,
                    updated_at = now();
                """;
            await using var parCmd = new NpgsqlCommand(parSql, connection, tx);
            parCmd.Parameters.AddWithValue("tenantId", tenantId);
            parCmd.Parameters.AddWithValue("outletId", outletId);
            parCmd.Parameters.AddWithValue("itemId", itemId);
            parCmd.Parameters.AddWithValue("parLevel", Math.Max(0, request.InitialParLevel ?? 0));
            parCmd.Parameters.AddWithValue("reorderPoint", Math.Max(0, request.InitialReorderPoint ?? 0));
            await parCmd.ExecuteNonQueryAsync(cancellationToken);
        }

        await tx.CommitAsync(cancellationToken);
        return (await GetItemByIdAsync(tenantId, itemId, cancellationToken))!;
    }

    public async Task<InventoryItemDto?> UpdateItemAsync(
        Guid tenantId,
        Guid itemId,
        UpsertInventoryItemRequest request,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            UPDATE public.inventory_items
            SET name = @name,
                sku = @sku,
                store_category = @storeCategory,
                base_unit = @baseUnit,
                default_supplier_id = @defaultSupplierId,
                is_active = @isActive,
                updated_at = now()
            WHERE id = @itemId AND tenant_id = @tenantId;
            """;

        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using (var cmd = new NpgsqlCommand(sql, connection))
        {
            cmd.Parameters.AddWithValue("itemId", itemId);
            cmd.Parameters.AddWithValue("tenantId", tenantId);
            BindItemParams(cmd, request);
            if (await cmd.ExecuteNonQueryAsync(cancellationToken) == 0)
            {
                return null;
            }
        }

        return await GetItemByIdAsync(tenantId, itemId, cancellationToken);
    }

    public async Task<IReadOnlyList<OutletStockItemDto>> GetOutletStockAsync(
        Guid tenantId,
        Guid outletId,
        string? storeCategory = null,
        string? level = null,
        string? search = null,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            SELECT
                i.id, i.tenant_id, @outletId AS outlet_id,
                i.name, i.sku, i.store_category, i.base_unit, s.name AS supplier_name,
                COALESCE(b.quantity_on_hand, 0) AS quantity_on_hand,
                COALESCE(b.par_level, 0) AS par_level,
                COALESCE(b.reorder_point, 0) AS reorder_point,
                COALESCE(b.avg_unit_cost, 0) AS avg_unit_cost,
                b.last_restocked_at,
                b.updated_at,
                COALESCE(b.version, 0) AS version
            FROM public.inventory_items i
            LEFT JOIN public.inventory_suppliers s ON s.id = i.default_supplier_id
            LEFT JOIN public.outlet_inventory_balances b
                   ON b.inventory_item_id = i.id AND b.outlet_id = @outletId AND b.tenant_id = @tenantId
            WHERE i.tenant_id = @tenantId
              AND i.is_active = true
              AND (@storeCategory IS NULL OR lower(i.store_category) = lower(@storeCategory))
              AND (
                    @search IS NULL
                    OR i.name ILIKE '%' || @search || '%'
                    OR (i.sku IS NOT NULL AND i.sku ILIKE '%' || @search || '%')
                    OR (s.name IS NOT NULL AND s.name ILIKE '%' || @search || '%')
                  )
            ORDER BY i.store_category ASC, i.name ASC;
            """;

        var list = new List<OutletStockItemDto>();
        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var cmd = new NpgsqlCommand(sql, connection);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.AddWithValue("outletId", outletId);
        cmd.Parameters.Add(new NpgsqlParameter("storeCategory", NpgsqlDbType.Text) { Value = (object?)storeCategory ?? DBNull.Value });
        cmd.Parameters.Add(new NpgsqlParameter("search", NpgsqlDbType.Text) { Value = (object?)search ?? DBNull.Value });

        await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
        {
            var dto = ReadOutletStock(reader);
            if (level is not null && !string.Equals(dto.StockLevel, level, StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }
            list.Add(dto);
        }
        return list;
    }

    public async Task<OutletStockItemDto?> UpdateOutletParAsync(
        Guid tenantId,
        Guid outletId,
        Guid itemId,
        decimal parLevel,
        decimal reorderPoint,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            INSERT INTO public.outlet_inventory_balances (
                tenant_id, outlet_id, inventory_item_id, quantity_on_hand, par_level, reorder_point)
            VALUES (
                @tenantId, @outletId, @itemId, 0, @parLevel, @reorderPoint)
            ON CONFLICT (outlet_id, inventory_item_id) DO UPDATE SET
                par_level = EXCLUDED.par_level,
                reorder_point = EXCLUDED.reorder_point,
                version = public.outlet_inventory_balances.version + 1,
                updated_at = now();
            """;

        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using (var cmd = new NpgsqlCommand(sql, connection))
        {
            cmd.Parameters.AddWithValue("tenantId", tenantId);
            cmd.Parameters.AddWithValue("outletId", outletId);
            cmd.Parameters.AddWithValue("itemId", itemId);
            cmd.Parameters.AddWithValue("parLevel", parLevel);
            cmd.Parameters.AddWithValue("reorderPoint", reorderPoint);
            await cmd.ExecuteNonQueryAsync(cancellationToken);
        }

        return await LoadSingleOutletStockAsync(connection, null, tenantId, outletId, itemId, cancellationToken);
    }

    public async Task<InventoryResult<OutletStockItemDto>> ApplyInboundMovementAsync(
        Guid tenantId,
        Guid outletId,
        Guid itemId,
        decimal quantity,
        decimal unitCost,
        string movementType,
        string? referenceType,
        Guid? referenceId,
        string? reason,
        Guid? actorId,
        string idempotencyKey,
        CancellationToken cancellationToken = default)
    {
        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var tx = await connection.BeginTransactionAsync(cancellationToken);

        var (oldQty, _, _, oldAvgCost, _) = await LockOrCreateBalanceRowAsync(connection, tx, tenantId, outletId, itemId, cancellationToken);

        const string existingKeySql = """
            SELECT inventory_item_id
            FROM public.inventory_movements
            WHERE tenant_id = @tenantId AND outlet_id = @outletId AND idempotency_key = @idempotencyKey
            LIMIT 1;
            """;
        await using (var keyCmd = new NpgsqlCommand(existingKeySql, connection, tx))
        {
            keyCmd.Parameters.AddWithValue("tenantId", tenantId);
            keyCmd.Parameters.AddWithValue("outletId", outletId);
            keyCmd.Parameters.AddWithValue("idempotencyKey", idempotencyKey);
            var existingObj = await keyCmd.ExecuteScalarAsync(cancellationToken);
            if (existingObj is Guid existingItemId)
            {
                if (existingItemId != itemId)
                {
                    return new InventoryResult<OutletStockItemDto>(
                        false,
                        409,
                        "Idempotency key was already used for another ingredient.");
                }

                var replayDto = await LoadSingleOutletStockAsync(connection, tx, tenantId, outletId, itemId, cancellationToken);
                await tx.CommitAsync(cancellationToken);
                return new InventoryResult<OutletStockItemDto>(true, 200, Data: replayDto);
            }
        }

        var newQty = Math.Round(oldQty + quantity, 3, MidpointRounding.AwayFromZero);
        var newAvgCost = newQty > 0
            ? Math.Round(((oldQty * oldAvgCost) + (quantity * unitCost)) / newQty, 2, MidpointRounding.AwayFromZero)
            : unitCost;

        const string updateSql = """
            UPDATE public.outlet_inventory_balances
            SET quantity_on_hand = @newQty,
                avg_unit_cost = @newAvgCost,
                last_restocked_at = now(),
                version = version + 1,
                updated_at = now()
            WHERE tenant_id = @tenantId AND outlet_id = @outletId AND inventory_item_id = @itemId;
            """;
        await using (var upd = new NpgsqlCommand(updateSql, connection, tx))
        {
            upd.Parameters.AddWithValue("newQty", newQty);
            upd.Parameters.AddWithValue("newAvgCost", newAvgCost);
            upd.Parameters.AddWithValue("tenantId", tenantId);
            upd.Parameters.AddWithValue("outletId", outletId);
            upd.Parameters.AddWithValue("itemId", itemId);
            await upd.ExecuteNonQueryAsync(cancellationToken);
        }

        await InsertMovementAsync(
            connection, tx, tenantId, outletId, itemId, movementType,
            quantity, newQty, unitCost, referenceType, referenceId, idempotencyKey, reason, actorId, cancellationToken);

        await tx.CommitAsync(cancellationToken);
        var dto = await LoadSingleOutletStockAsync(connection, null, tenantId, outletId, itemId, cancellationToken);
        return new InventoryResult<OutletStockItemDto>(true, 200, Data: dto);
    }

    public async Task<InventoryResult<OutletStockItemDto>> ApplyAdjustmentMovementAsync(
        Guid tenantId,
        Guid outletId,
        Guid itemId,
        string movementType,
        decimal quantity,
        string reason,
        Guid? actorId,
        long? expectedVersion = null,
        CancellationToken cancellationToken = default)
    {
        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var tx = await connection.BeginTransactionAsync(cancellationToken);

        var (oldQty, _, _, oldAvgCost, currentVersion) = await LockOrCreateBalanceRowAsync(connection, tx, tenantId, outletId, itemId, cancellationToken);

        if (expectedVersion.HasValue && currentVersion != expectedVersion.Value)
        {
            return new InventoryResult<OutletStockItemDto>(
                false,
                409,
                $"Stock balance changed (expected version {expectedVersion.Value}, current {currentVersion}). Refresh and retry.");
        }

        decimal delta = movementType switch
        {
            InventoryMovementTypes.Wastage or InventoryMovementTypes.Spoilage => -Math.Abs(quantity),
            InventoryMovementTypes.StockTake => Math.Round(quantity - oldQty, 3, MidpointRounding.AwayFromZero),
            _ => quantity
        };

        if (delta == 0)
        {
            return new InventoryResult<OutletStockItemDto>(false, 400, "Stock-take count matches current balance; no adjustment needed.");
        }

        var newQty = Math.Round(oldQty + delta, 3, MidpointRounding.AwayFromZero);
        if (newQty < 0)
        {
            return new InventoryResult<OutletStockItemDto>(
                false,
                409,
                $"Insufficient stock on hand ({oldQty:0.###}) to deduct {Math.Abs(delta):0.###}.");
        }

        const string updateSql = """
            UPDATE public.outlet_inventory_balances
            SET quantity_on_hand = @newQty,
                version = version + 1,
                updated_at = now()
            WHERE tenant_id = @tenantId AND outlet_id = @outletId AND inventory_item_id = @itemId;
            """;
        await using (var upd = new NpgsqlCommand(updateSql, connection, tx))
        {
            upd.Parameters.AddWithValue("newQty", newQty);
            upd.Parameters.AddWithValue("tenantId", tenantId);
            upd.Parameters.AddWithValue("outletId", outletId);
            upd.Parameters.AddWithValue("itemId", itemId);
            await upd.ExecuteNonQueryAsync(cancellationToken);
        }

        await InsertMovementAsync(
            connection, tx, tenantId, outletId, itemId, movementType,
            delta, newQty, oldAvgCost, null, null, null, reason, actorId, cancellationToken);

        await tx.CommitAsync(cancellationToken);
        var dto = await LoadSingleOutletStockAsync(connection, null, tenantId, outletId, itemId, cancellationToken);
        return new InventoryResult<OutletStockItemDto>(true, 200, Data: dto);
    }

    public async Task<IReadOnlyList<InventoryMovementDto>> GetMovementsAsync(
        Guid tenantId,
        Guid outletId,
        Guid? itemId = null,
        int limit = 100,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            SELECT
                m.id, m.tenant_id, m.outlet_id, m.inventory_item_id,
                i.name AS item_name, i.base_unit, m.movement_type,
                m.quantity_delta, m.balance_after, m.unit_cost,
                m.reference_type, m.reference_id, m.reason, m.actor_id, m.created_at
            FROM public.inventory_movements m
            INNER JOIN public.inventory_items i ON i.id = m.inventory_item_id
            WHERE m.tenant_id = @tenantId
              AND m.outlet_id = @outletId
              AND (@itemId IS NULL OR m.inventory_item_id = @itemId)
            ORDER BY m.created_at DESC
            LIMIT @limit;
            """;

        var list = new List<InventoryMovementDto>();
        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var cmd = new NpgsqlCommand(sql, connection);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.AddWithValue("outletId", outletId);
        cmd.Parameters.Add(new NpgsqlParameter("itemId", NpgsqlDbType.Uuid) { Value = (object?)itemId ?? DBNull.Value });
        cmd.Parameters.AddWithValue("limit", limit);

        await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
        {
            list.Add(new InventoryMovementDto(
                reader.GetGuid(0),
                reader.GetGuid(1),
                reader.GetGuid(2),
                reader.GetGuid(3),
                reader.GetString(4),
                reader.GetString(5),
                reader.GetString(6),
                reader.GetDecimal(7),
                reader.GetDecimal(8),
                reader.GetDecimal(9),
                reader.IsDBNull(10) ? null : reader.GetString(10),
                reader.IsDBNull(11) ? null : reader.GetGuid(11),
                reader.IsDBNull(12) ? null : reader.GetString(12),
                reader.IsDBNull(13) ? null : reader.GetGuid(13),
                reader.GetFieldValue<DateTimeOffset>(14)));
        }
        return list;
    }

    public async Task<IReadOnlyList<MenuItemRecipeLineDto>> GetRecipesAsync(
        Guid tenantId,
        Guid? menuItemId = null,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            SELECT
                r.id, r.menu_item_id, r.variant_id, r.inventory_item_id,
                i.name AS ingredient_name, r.quantity_required, r.unit,
                i.base_unit,
                COALESCE((
                    SELECT AVG(b.avg_unit_cost)
                    FROM public.outlet_inventory_balances b
                    WHERE b.tenant_id = r.tenant_id AND b.inventory_item_id = r.inventory_item_id AND b.avg_unit_cost > 0
                ), 0) AS est_cost
            FROM public.menu_item_recipes r
            INNER JOIN public.inventory_items i ON i.id = r.inventory_item_id
            WHERE r.tenant_id = @tenantId
              AND (@menuItemId IS NULL OR r.menu_item_id = @menuItemId)
            ORDER BY i.name ASC;
            """;

        var list = new List<MenuItemRecipeLineDto>();
        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var cmd = new NpgsqlCommand(sql, connection);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.Add(new NpgsqlParameter("menuItemId", NpgsqlDbType.Uuid) { Value = (object?)menuItemId ?? DBNull.Value });

        await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
        {
            var recipeUnit = reader.GetString(6);
            var baseUnit = reader.GetString(7);
            var baseCost = reader.GetDecimal(8);
            var convertedUnitCost = InventoryUnits.ConvertCostPerUnit(baseCost, baseUnit, recipeUnit);
            list.Add(new MenuItemRecipeLineDto(
                reader.GetGuid(0),
                reader.GetGuid(1),
                reader.IsDBNull(2) ? null : reader.GetGuid(2),
                reader.GetGuid(3),
                reader.GetString(4),
                reader.GetDecimal(5),
                recipeUnit,
                Math.Round(convertedUnitCost, 4, MidpointRounding.AwayFromZero)));
        }
        return list;
    }

    public async Task<IReadOnlyList<MenuItemRecipeLineDto>> ReplaceMenuItemRecipeAsync(
        Guid tenantId,
        Guid menuItemId,
        IReadOnlyList<RecipeIngredientInput> ingredients,
        CancellationToken cancellationToken = default)
    {
        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var tx = await connection.BeginTransactionAsync(cancellationToken);

        const string deleteSql = "DELETE FROM public.menu_item_recipes WHERE tenant_id = @tenantId AND menu_item_id = @menuItemId;";
        await using (var del = new NpgsqlCommand(deleteSql, connection, tx))
        {
            del.Parameters.AddWithValue("tenantId", tenantId);
            del.Parameters.AddWithValue("menuItemId", menuItemId);
            await del.ExecuteNonQueryAsync(cancellationToken);
        }

        const string insertSql = """
            INSERT INTO public.menu_item_recipes (tenant_id, menu_item_id, variant_id, inventory_item_id, quantity_required, unit)
            VALUES (@tenantId, @menuItemId, @variantId, @inventoryItemId, @qty, @unit);
            """;
        foreach (var line in ingredients)
        {
            await using var ins = new NpgsqlCommand(insertSql, connection, tx);
            ins.Parameters.AddWithValue("tenantId", tenantId);
            ins.Parameters.AddWithValue("menuItemId", menuItemId);
            ins.Parameters.Add(new NpgsqlParameter("variantId", NpgsqlDbType.Uuid) { Value = (object?)line.VariantId ?? DBNull.Value });
            ins.Parameters.AddWithValue("inventoryItemId", line.InventoryItemId);
            ins.Parameters.AddWithValue("qty", line.QuantityRequired);
            ins.Parameters.AddWithValue("unit", line.Unit!);
            await ins.ExecuteNonQueryAsync(cancellationToken);
        }

        await tx.CommitAsync(cancellationToken);
        return await GetRecipesAsync(tenantId, menuItemId, cancellationToken);
    }

    private static async Task<(decimal Qty, decimal Par, decimal Reorder, decimal AvgCost, long Version)> LockOrCreateBalanceRowAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction tx,
        Guid tenantId,
        Guid outletId,
        Guid itemId,
        CancellationToken cancellationToken)
    {
        const string ensureSql = """
            INSERT INTO public.outlet_inventory_balances (tenant_id, outlet_id, inventory_item_id)
            VALUES (@tenantId, @outletId, @itemId)
            ON CONFLICT (outlet_id, inventory_item_id) DO NOTHING;
            """;
        await using (var ensure = new NpgsqlCommand(ensureSql, connection, tx))
        {
            ensure.Parameters.AddWithValue("tenantId", tenantId);
            ensure.Parameters.AddWithValue("outletId", outletId);
            ensure.Parameters.AddWithValue("itemId", itemId);
            await ensure.ExecuteNonQueryAsync(cancellationToken);
        }

        const string lockSql = """
            SELECT quantity_on_hand, par_level, reorder_point, avg_unit_cost, version
            FROM public.outlet_inventory_balances
            WHERE tenant_id = @tenantId AND outlet_id = @outletId AND inventory_item_id = @itemId
            FOR UPDATE;
            """;
        await using var lockCmd = new NpgsqlCommand(lockSql, connection, tx);
        lockCmd.Parameters.AddWithValue("tenantId", tenantId);
        lockCmd.Parameters.AddWithValue("outletId", outletId);
        lockCmd.Parameters.AddWithValue("itemId", itemId);

        await using var reader = await lockCmd.ExecuteReaderAsync(cancellationToken);
        if (!await reader.ReadAsync(cancellationToken))
        {
            throw new InvalidOperationException("Failed to lock or initialize outlet inventory balance row.");
        }
        return (reader.GetDecimal(0), reader.GetDecimal(1), reader.GetDecimal(2), reader.GetDecimal(3), reader.GetInt64(4));
    }

    private static async Task InsertMovementAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction tx,
        Guid tenantId,
        Guid outletId,
        Guid itemId,
        string movementType,
        decimal quantityDelta,
        decimal balanceAfter,
        decimal unitCost,
        string? referenceType,
        Guid? referenceId,
        string? idempotencyKey,
        string? reason,
        Guid? actorId,
        CancellationToken cancellationToken)
    {
        const string sql = """
            INSERT INTO public.inventory_movements (
                tenant_id, outlet_id, inventory_item_id, movement_type, quantity_delta,
                balance_after, unit_cost, reference_type, reference_id, idempotency_key, reason, actor_id)
            VALUES (
                @tenantId, @outletId, @itemId, @movementType, @delta,
                @balanceAfter, @unitCost, @refType, @refId, @idempotencyKey, @reason, @actorId);
            """;

        await using var cmd = new NpgsqlCommand(sql, connection, tx);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.AddWithValue("outletId", outletId);
        cmd.Parameters.AddWithValue("itemId", itemId);
        cmd.Parameters.AddWithValue("movementType", movementType);
        cmd.Parameters.AddWithValue("delta", quantityDelta);
        cmd.Parameters.AddWithValue("balanceAfter", balanceAfter);
        cmd.Parameters.AddWithValue("unitCost", unitCost);
        AddNullableText(cmd, "refType", referenceType);
        cmd.Parameters.Add(new NpgsqlParameter("refId", NpgsqlDbType.Uuid) { Value = (object?)referenceId ?? DBNull.Value });
        AddNullableText(cmd, "idempotencyKey", idempotencyKey);
        AddNullableText(cmd, "reason", reason);
        cmd.Parameters.Add(new NpgsqlParameter("actorId", NpgsqlDbType.Uuid) { Value = (object?)actorId ?? DBNull.Value });
        await cmd.ExecuteNonQueryAsync(cancellationToken);
    }

    private static async Task<OutletStockItemDto?> LoadSingleOutletStockAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction? tx,
        Guid tenantId,
        Guid outletId,
        Guid itemId,
        CancellationToken cancellationToken)
    {
        const string sql = """
            SELECT
                i.id, i.tenant_id, @outletId AS outlet_id,
                i.name, i.sku, i.store_category, i.base_unit, s.name AS supplier_name,
                COALESCE(b.quantity_on_hand, 0) AS quantity_on_hand,
                COALESCE(b.par_level, 0) AS par_level,
                COALESCE(b.reorder_point, 0) AS reorder_point,
                COALESCE(b.avg_unit_cost, 0) AS avg_unit_cost,
                b.last_restocked_at,
                b.updated_at,
                COALESCE(b.version, 0) AS version
            FROM public.inventory_items i
            LEFT JOIN public.inventory_suppliers s ON s.id = i.default_supplier_id
            LEFT JOIN public.outlet_inventory_balances b
                   ON b.inventory_item_id = i.id AND b.outlet_id = @outletId AND b.tenant_id = @tenantId
            WHERE i.tenant_id = @tenantId AND i.id = @itemId
            LIMIT 1;
            """;

        await using var cmd = new NpgsqlCommand(sql, connection, tx);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.AddWithValue("outletId", outletId);
        cmd.Parameters.AddWithValue("itemId", itemId);

        await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
        return await reader.ReadAsync(cancellationToken) ? ReadOutletStock(reader) : null;
    }

    private static void AddNullableText(NpgsqlCommand cmd, string name, string? value)
    {
        cmd.Parameters.Add(new NpgsqlParameter(name, NpgsqlDbType.Text) { Value = (object?)value ?? DBNull.Value });
    }

    private static void BindSupplierParams(NpgsqlCommand cmd, UpsertInventorySupplierRequest req)
    {
        cmd.Parameters.AddWithValue("name", req.Name);
        AddNullableText(cmd, "contactName", req.ContactName);
        AddNullableText(cmd, "phone", req.Phone);
        AddNullableText(cmd, "email", req.Email);
        AddNullableText(cmd, "gstNumber", req.GstNumber);
        cmd.Parameters.AddWithValue("isActive", req.IsActive);
    }

    private static void BindItemParams(NpgsqlCommand cmd, UpsertInventoryItemRequest req)
    {
        cmd.Parameters.AddWithValue("name", req.Name);
        AddNullableText(cmd, "sku", req.Sku);
        cmd.Parameters.AddWithValue("storeCategory", req.StoreCategory);
        cmd.Parameters.AddWithValue("baseUnit", req.BaseUnit);
        cmd.Parameters.Add(new NpgsqlParameter("defaultSupplierId", NpgsqlDbType.Uuid) { Value = (object?)req.DefaultSupplierId ?? DBNull.Value });
        cmd.Parameters.AddWithValue("isActive", req.IsActive);
    }

    private static InventorySupplierDto ReadSupplier(NpgsqlDataReader r) =>
        new(
            r.GetGuid(0),
            r.GetGuid(1),
            r.GetString(2),
            r.IsDBNull(3) ? null : r.GetString(3),
            r.IsDBNull(4) ? null : r.GetString(4),
            r.IsDBNull(5) ? null : r.GetString(5),
            r.IsDBNull(6) ? null : r.GetString(6),
            r.GetBoolean(7),
            r.GetFieldValue<DateTimeOffset>(8),
            r.GetFieldValue<DateTimeOffset>(9));

    private static InventoryItemDto ReadItem(NpgsqlDataReader r) =>
        new(
            r.GetGuid(0),
            r.GetGuid(1),
            r.GetString(2),
            r.IsDBNull(3) ? null : r.GetString(3),
            r.GetString(4),
            r.GetString(5),
            r.IsDBNull(6) ? null : r.GetGuid(6),
            r.IsDBNull(7) ? null : r.GetString(7),
            r.GetBoolean(8),
            r.GetFieldValue<DateTimeOffset>(9),
            r.GetFieldValue<DateTimeOffset>(10));

    private static OutletStockItemDto ReadOutletStock(NpgsqlDataReader r)
    {
        var qty = r.GetDecimal(8);
        var par = r.GetDecimal(9);
        var reorder = r.GetDecimal(10);
        var avgCost = r.GetDecimal(11);
        return new OutletStockItemDto(
            r.GetGuid(0),
            r.GetGuid(1),
            r.GetGuid(2),
            r.GetString(3),
            r.IsDBNull(4) ? null : r.GetString(4),
            r.GetString(5),
            r.GetString(6),
            r.IsDBNull(7) ? null : r.GetString(7),
            qty,
            par,
            reorder,
            avgCost,
            Math.Round(qty * avgCost, 2, MidpointRounding.AwayFromZero),
            InventoryStockLevels.Compute(qty, par, reorder),
            r.IsDBNull(12) ? null : r.GetFieldValue<DateTimeOffset>(12),
            r.IsDBNull(13) ? null : r.GetFieldValue<DateTimeOffset>(13),
            r.GetInt64(14));
    }
}
