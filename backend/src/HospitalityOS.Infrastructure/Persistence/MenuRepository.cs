using HospitalityOS.Application.Abstractions.Menu;
using HospitalityOS.Application.DTOs.Menu;
using Npgsql;
using NpgsqlTypes;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed partial class MenuRepository : IMenuRepository
{
    private readonly IDbConnectionFactory _connectionFactory;

    public MenuRepository(IDbConnectionFactory connectionFactory)
    {
        _connectionFactory = connectionFactory;
    }

    public async Task<IReadOnlyList<OutletDto>> GetOutletsAsync(
        Guid tenantId,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            SELECT id, tenant_id, name, code, is_active, created_at, updated_at
            FROM public.outlets
            WHERE tenant_id = @tenantId
            ORDER BY created_at ASC;
            """;

        var list = new List<OutletDto>();
        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var cmd = new NpgsqlCommand(sql, connection);
        cmd.Parameters.AddWithValue("tenantId", tenantId);

        await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
        {
            list.Add(ReadOutlet(reader));
        }

        return list;
    }

    public async Task<OutletDto?> GetOutletByIdAsync(
        Guid tenantId,
        Guid outletId,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            SELECT id, tenant_id, name, code, is_active, created_at, updated_at
            FROM public.outlets
            WHERE tenant_id = @tenantId AND id = @outletId
            LIMIT 1;
            """;

        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var cmd = new NpgsqlCommand(sql, connection);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.AddWithValue("outletId", outletId);

        await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
        return await reader.ReadAsync(cancellationToken) ? ReadOutlet(reader) : null;
    }

    public async Task<bool> OutletCodeExistsAsync(
        Guid tenantId,
        string code,
        Guid? excludeOutletId = null,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            SELECT EXISTS (
                SELECT 1
                FROM public.outlets
                WHERE tenant_id = @tenantId
                  AND code IS NOT NULL
                  AND lower(code) = lower(@code)
                  AND (@excludeId IS NULL OR id <> @excludeId)
            );
            """;

        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var cmd = new NpgsqlCommand(sql, connection);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.AddWithValue("code", code);
        cmd.Parameters.Add(new NpgsqlParameter("excludeId", NpgsqlDbType.Uuid) { Value = (object?)excludeOutletId ?? DBNull.Value });
        return await cmd.ExecuteScalarAsync(cancellationToken) is true;
    }

    public async Task<OutletDto> CreateOutletAsync(
        Guid tenantId,
        UpsertOutletRequest request,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            INSERT INTO public.outlets (tenant_id, name, code, is_active)
            VALUES (@tenantId, @name, @code, @isActive)
            RETURNING id, tenant_id, name, code, is_active, created_at, updated_at;
            """;

        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var tx = await connection.BeginNamedTransactionAsync(cancellationToken);
        await using var cmd = new NpgsqlCommand(sql, connection, tx);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.AddWithValue("name", request.Name);
        cmd.Parameters.AddWithValue("code", (object?)request.Code ?? DBNull.Value);
        cmd.Parameters.AddWithValue("isActive", request.IsActive);

        await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
        await reader.ReadAsync(cancellationToken);
        var created = ReadOutlet(reader);
        await reader.DisposeAsync();
        await tx.CommitAsync(cancellationToken);
        return created;
    }

    public async Task<OutletDto?> UpdateOutletAsync(
        Guid tenantId,
        Guid outletId,
        UpsertOutletRequest request,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            UPDATE public.outlets
            SET name = @name,
                code = @code,
                is_active = @isActive,
                updated_at = now()
            WHERE id = @outletId AND tenant_id = @tenantId
            RETURNING id, tenant_id, name, code, is_active, created_at, updated_at;
            """;

        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var tx = await connection.BeginNamedTransactionAsync(cancellationToken);
        await CatalogTransactionLock.Acquire(connection, tx, tenantId, cancellationToken);
        await using var cmd = new NpgsqlCommand(sql, connection, tx);
        cmd.Parameters.AddWithValue("outletId", outletId);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.AddWithValue("name", request.Name);
        cmd.Parameters.AddWithValue("code", (object?)request.Code ?? DBNull.Value);
        cmd.Parameters.AddWithValue("isActive", request.IsActive);

        await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
        var result = await reader.ReadAsync(cancellationToken) ? ReadOutlet(reader) : null;
        await reader.DisposeAsync();
        await tx.CommitAsync(cancellationToken);
        return result;
    }

    public async Task<IReadOnlyList<KitchenStationDto>> GetKitchenStationsAsync(
        Guid tenantId,
        Guid? outletId = null,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            SELECT id, tenant_id, outlet_id, name, sort_order, is_active, created_at, updated_at
            FROM public.kitchen_stations
            WHERE tenant_id = @tenantId
              AND (@outletId IS NULL OR outlet_id IS NULL OR outlet_id = @outletId)
            ORDER BY sort_order ASC, name ASC;
            """;

        var list = new List<KitchenStationDto>();
        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var cmd = new NpgsqlCommand(sql, connection);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.Add(new NpgsqlParameter("outletId", NpgsqlDbType.Uuid) { Value = (object?)outletId ?? DBNull.Value });

        await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
        {
            list.Add(ReadKitchenStation(reader));
        }
        return list;
    }

    public async Task<KitchenStationDto?> GetKitchenStationByIdAsync(
        Guid tenantId,
        Guid stationId,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            SELECT id, tenant_id, outlet_id, name, sort_order, is_active, created_at, updated_at
            FROM public.kitchen_stations
            WHERE tenant_id = @tenantId AND id = @stationId
            LIMIT 1;
            """;

        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var cmd = new NpgsqlCommand(sql, connection);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.AddWithValue("stationId", stationId);

        await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
        return await reader.ReadAsync(cancellationToken) ? ReadKitchenStation(reader) : null;
    }

    public async Task<bool> KitchenStationNameExistsAsync(
        Guid tenantId,
        Guid? outletId,
        string name,
        Guid? excludeStationId = null,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            SELECT EXISTS (
                SELECT 1
                FROM public.kitchen_stations
                WHERE tenant_id = @tenantId
                  AND COALESCE(outlet_id, '00000000-0000-0000-0000-000000000000'::uuid)
                      = COALESCE(@outletId, '00000000-0000-0000-0000-000000000000'::uuid)
                  AND lower(name) = lower(@name)
                  AND (@excludeId IS NULL OR id <> @excludeId)
            );
            """;

        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var cmd = new NpgsqlCommand(sql, connection);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.Add(new NpgsqlParameter("outletId", NpgsqlDbType.Uuid) { Value = (object?)outletId ?? DBNull.Value });
        cmd.Parameters.AddWithValue("name", name);
        cmd.Parameters.Add(new NpgsqlParameter("excludeId", NpgsqlDbType.Uuid) { Value = (object?)excludeStationId ?? DBNull.Value });
        return await cmd.ExecuteScalarAsync(cancellationToken) is true;
    }

    public async Task<KitchenStationDto> CreateKitchenStationAsync(
        Guid tenantId,
        UpsertKitchenStationRequest request,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            INSERT INTO public.kitchen_stations (tenant_id, outlet_id, name, sort_order, is_active)
            VALUES (@tenantId, @outletId, @name, @sortOrder, @isActive)
            RETURNING id, tenant_id, outlet_id, name, sort_order, is_active, created_at, updated_at;
            """;

        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var tx = await connection.BeginNamedTransactionAsync(cancellationToken);
        await using var cmd = new NpgsqlCommand(sql, connection, tx);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.Add(new NpgsqlParameter("outletId", NpgsqlDbType.Uuid) { Value = (object?)request.OutletId ?? DBNull.Value });
        cmd.Parameters.AddWithValue("name", request.Name);
        cmd.Parameters.AddWithValue("sortOrder", request.SortOrder);
        cmd.Parameters.AddWithValue("isActive", request.IsActive);

        await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
        await reader.ReadAsync(cancellationToken);
        var created = ReadKitchenStation(reader);
        await reader.DisposeAsync();
        await tx.CommitAsync(cancellationToken);
        return created;
    }

    public async Task<KitchenStationDto?> UpdateKitchenStationAsync(
        Guid tenantId,
        Guid stationId,
        UpsertKitchenStationRequest request,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            UPDATE public.kitchen_stations
            SET outlet_id = @outletId,
                name = @name,
                sort_order = @sortOrder,
                is_active = @isActive,
                updated_at = now()
            WHERE id = @stationId AND tenant_id = @tenantId
            RETURNING id, tenant_id, outlet_id, name, sort_order, is_active, created_at, updated_at;
            """;

        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var tx = await connection.BeginNamedTransactionAsync(cancellationToken);
        await using var cmd = new NpgsqlCommand(sql, connection, tx);
        cmd.Parameters.AddWithValue("stationId", stationId);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.Add(new NpgsqlParameter("outletId", NpgsqlDbType.Uuid) { Value = (object?)request.OutletId ?? DBNull.Value });
        cmd.Parameters.AddWithValue("name", request.Name);
        cmd.Parameters.AddWithValue("sortOrder", request.SortOrder);
        cmd.Parameters.AddWithValue("isActive", request.IsActive);

        await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
        var updated = await reader.ReadAsync(cancellationToken) ? ReadKitchenStation(reader) : null;
        await reader.DisposeAsync();
        await tx.CommitAsync(cancellationToken);
        return updated;
    }

    public async Task<int> CountDishesAtStationAsync(
        Guid tenantId,
        Guid stationId,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            SELECT count(*)::int FROM public.menu_items
            WHERE tenant_id = @tenantId AND station_id = @stationId AND archived_at IS NULL;
            """;
        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var cmd = new NpgsqlCommand(sql, connection);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.AddWithValue("stationId", stationId);
        return (int)(await cmd.ExecuteScalarAsync(cancellationToken))!;
    }

    public async Task<bool> DeleteKitchenStationAsync(
        Guid tenantId,
        Guid stationId,
        CancellationToken cancellationToken = default)
    {
        const string sql = "DELETE FROM public.kitchen_stations WHERE id = @stationId AND tenant_id = @tenantId;";
        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var tx = await connection.BeginNamedTransactionAsync(cancellationToken);
        await using var cmd = new NpgsqlCommand(sql, connection, tx);
        cmd.Parameters.AddWithValue("stationId", stationId);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        var deleted = await cmd.ExecuteNonQueryAsync(cancellationToken) > 0;
        await tx.CommitAsync(cancellationToken);
        return deleted;
    }

    public async Task<IReadOnlyList<MenuCategoryDto>> GetCategoriesAsync(
        Guid tenantId,
        bool includeArchived = false,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            SELECT id, tenant_id, name, slug, description, sort_order, is_active, archived_at, created_at, updated_at
            FROM public.menu_categories
            WHERE tenant_id = @tenantId
              AND (@includeArchived OR archived_at IS NULL)
            ORDER BY sort_order ASC, name ASC;
            """;

        var list = new List<MenuCategoryDto>();
        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var cmd = new NpgsqlCommand(sql, connection);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.AddWithValue("includeArchived", includeArchived);

        await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
        {
            list.Add(ReadCategory(reader));
        }
        await reader.DisposeAsync();
        return await WithDefaultsAsync(connection, null, tenantId, list, cancellationToken);
    }

    public async Task<MenuCategoryDto?> GetCategoryByIdAsync(
        Guid tenantId,
        Guid categoryId,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            SELECT id, tenant_id, name, slug, description, sort_order, is_active, archived_at, created_at, updated_at
            FROM public.menu_categories
            WHERE tenant_id = @tenantId AND id = @categoryId
            LIMIT 1;
            """;

        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var cmd = new NpgsqlCommand(sql, connection);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.AddWithValue("categoryId", categoryId);

        await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
        if (!await reader.ReadAsync(cancellationToken)) return null;
        var category = ReadCategory(reader);
        await reader.DisposeAsync();
        return (await WithDefaultsAsync(connection, null, tenantId, [category], cancellationToken))[0];
    }

    public async Task<bool> CategorySlugExistsAsync(
        Guid tenantId,
        string slug,
        Guid? excludeCategoryId = null,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            SELECT EXISTS (
                SELECT 1
                FROM public.menu_categories
                WHERE tenant_id = @tenantId
                  AND lower(slug) = lower(@slug)
                  AND (@excludeId IS NULL OR id <> @excludeId)
            );
            """;

        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var cmd = new NpgsqlCommand(sql, connection);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.AddWithValue("slug", slug);
        cmd.Parameters.Add(new NpgsqlParameter("excludeId", NpgsqlDbType.Uuid) { Value = (object?)excludeCategoryId ?? DBNull.Value });
        return await cmd.ExecuteScalarAsync(cancellationToken) is true;
    }

    public async Task<MenuCategoryDto> CreateCategoryAsync(
        Guid tenantId,
        UpsertMenuCategoryRequest request,
        string normalizedSlug,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            INSERT INTO public.menu_categories (tenant_id, name, slug, description, sort_order, is_active)
            VALUES (@tenantId, @name, @slug, @description, @sortOrder, @isActive)
            RETURNING id, tenant_id, name, slug, description, sort_order, is_active, archived_at, created_at, updated_at;
            """;

        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var tx = await connection.BeginNamedTransactionAsync(cancellationToken);
        await CatalogTransactionLock.Acquire(connection, tx, tenantId, cancellationToken);
        await using var cmd = new NpgsqlCommand(sql, connection, tx);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.AddWithValue("name", request.Name);
        cmd.Parameters.AddWithValue("slug", normalizedSlug);
        cmd.Parameters.AddWithValue("description", (object?)request.Description ?? DBNull.Value);
        cmd.Parameters.AddWithValue("sortOrder", request.SortOrder);
        cmd.Parameters.AddWithValue("isActive", request.IsActive);

        await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
        await reader.ReadAsync(cancellationToken);
        var result = ReadCategory(reader);
        await reader.DisposeAsync();
        await SaveCategoryDefaultsAsync(connection, tx, tenantId, result.Id, request.Defaults, cancellationToken);
        result = (await WithDefaultsAsync(connection, tx, tenantId, [result], cancellationToken))[0];
        await tx.CommitAsync(cancellationToken);
        return result;
    }

    public async Task<MenuCategoryDto?> UpdateCategoryAsync(
        Guid tenantId,
        Guid categoryId,
        UpsertMenuCategoryRequest request,
        string normalizedSlug,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            UPDATE public.menu_categories
            SET name = @name,
                slug = @slug,
                description = @description,
                sort_order = @sortOrder,
                is_active = @isActive,
                updated_at = now()
            WHERE id = @categoryId AND tenant_id = @tenantId
            RETURNING id, tenant_id, name, slug, description, sort_order, is_active, archived_at, created_at, updated_at;
            """;

        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var tx = await connection.BeginNamedTransactionAsync(cancellationToken);
        await CatalogTransactionLock.Acquire(connection, tx, tenantId, cancellationToken);
        await using var cmd = new NpgsqlCommand(sql, connection, tx);
        cmd.Parameters.AddWithValue("categoryId", categoryId);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.AddWithValue("name", request.Name);
        cmd.Parameters.AddWithValue("slug", normalizedSlug);
        cmd.Parameters.AddWithValue("description", (object?)request.Description ?? DBNull.Value);
        cmd.Parameters.AddWithValue("sortOrder", request.SortOrder);
        cmd.Parameters.AddWithValue("isActive", request.IsActive);

        await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
        var result = await reader.ReadAsync(cancellationToken) ? ReadCategory(reader) : null;
        await reader.DisposeAsync();
        if (result is not null)
        {
            await SaveCategoryDefaultsAsync(connection, tx, tenantId, result.Id, request.Defaults, cancellationToken);
            result = (await WithDefaultsAsync(connection, tx, tenantId, [result], cancellationToken))[0];
        }
        await tx.CommitAsync(cancellationToken);
        return result;
    }

    public async Task<IReadOnlyList<MenuCategoryDto>> ReorderCategoriesAsync(
        Guid tenantId,
        IReadOnlyList<CategorySortOrderItem> items,
        CancellationToken cancellationToken = default)
    {
        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var tx = await connection.BeginNamedTransactionAsync(cancellationToken);

        const string sql = """
            UPDATE public.menu_categories
            SET sort_order = @sortOrder,
                updated_at = now()
            WHERE id = @categoryId AND tenant_id = @tenantId;
            """;

        foreach (var item in items)
        {
            await using var cmd = new NpgsqlCommand(sql, connection, tx);
            cmd.Parameters.AddWithValue("sortOrder", item.SortOrder);
            cmd.Parameters.AddWithValue("categoryId", item.CategoryId);
            cmd.Parameters.AddWithValue("tenantId", tenantId);
            await cmd.ExecuteNonQueryAsync(cancellationToken);
        }

        await tx.CommitAsync(cancellationToken);
        return await GetCategoriesAsync(tenantId, includeArchived: true, cancellationToken);
    }

    public async Task<MenuCategoryDto?> SetCategoryArchivedAsync(
        Guid tenantId,
        Guid categoryId,
        bool archived,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            UPDATE public.menu_categories
            SET archived_at = CASE WHEN @archived THEN now() ELSE NULL END,
                is_active = CASE WHEN @archived THEN false ELSE true END,
                updated_at = now()
            WHERE id = @categoryId AND tenant_id = @tenantId
            RETURNING id, tenant_id, name, slug, description, sort_order, is_active, archived_at, created_at, updated_at;
            """;

        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var tx = await connection.BeginNamedTransactionAsync(cancellationToken);
        await CatalogTransactionLock.Acquire(connection, tx, tenantId, cancellationToken);
        await using var cmd = new NpgsqlCommand(sql, connection, tx);
        cmd.Parameters.AddWithValue("categoryId", categoryId);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.AddWithValue("archived", archived);

        await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
        var result = await reader.ReadAsync(cancellationToken) ? ReadCategory(reader) : null;
        await reader.DisposeAsync();
        if (result is not null) result = (await WithDefaultsAsync(connection, tx, tenantId, [result], cancellationToken))[0];
        await tx.CommitAsync(cancellationToken);
        return result;
    }

    public async Task<bool> CategoryHasActiveItemsAsync(
        Guid tenantId,
        Guid categoryId,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            SELECT EXISTS (
                SELECT 1
                FROM public.menu_items
                WHERE tenant_id = @tenantId AND category_id = @categoryId AND archived_at IS NULL
            );
            """;
        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var cmd = new NpgsqlCommand(sql, connection);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.AddWithValue("categoryId", categoryId);
        return await cmd.ExecuteScalarAsync(cancellationToken) is true;
    }

    public async Task<bool> CategoryHasItemsAsync(
        Guid tenantId,
        Guid categoryId,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            SELECT EXISTS (
                SELECT 1 FROM public.menu_items WHERE tenant_id = @tenantId AND category_id = @categoryId
            );
            """;
        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var cmd = new NpgsqlCommand(sql, connection);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.AddWithValue("categoryId", categoryId);
        return await cmd.ExecuteScalarAsync(cancellationToken) is true;
    }

    public async Task<bool> DeleteCategoryAsync(
        Guid tenantId,
        Guid categoryId,
        CancellationToken cancellationToken = default)
    {
        const string sql = "DELETE FROM public.menu_categories WHERE id = @categoryId AND tenant_id = @tenantId;";
        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var tx = await connection.BeginNamedTransactionAsync(cancellationToken);
        await CatalogTransactionLock.Acquire(connection, tx, tenantId, cancellationToken);
        await using var cmd = new NpgsqlCommand(sql, connection, tx);
        cmd.Parameters.AddWithValue("categoryId", categoryId);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        var result = await cmd.ExecuteNonQueryAsync(cancellationToken) > 0;
        await tx.CommitAsync(cancellationToken);
        return result;
    }

    public async Task<IReadOnlyList<MenuItemDto>> GetMenuItemsAsync(
        Guid tenantId,
        Guid? categoryId = null,
        Guid? outletId = null,
        bool includeArchived = false,
        string? dietaryType = null,
        bool only86 = false,
        string? search = null,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            SELECT
                mi.id, mi.tenant_id, mi.category_id, mc.name AS category_name,
                mi.station_id, ks.name AS station_name,
                mi.name, mi.short_code, mi.description, mi.image_url, mi.dietary_type,
                mi.is_bestseller, mi.is_available, mi.base_price, mi.cost_price,
                mi.prep_time_minutes, mi.tax_category, mi.archived_at, mi.created_at, mi.updated_at,
                coalesce((to_jsonb(mi)->>'is_open_price')::boolean, false) AS is_open_price,
                to_jsonb(mi)->>'hsn_code' AS hsn_code, coalesce((to_jsonb(mi)->>'packing_charge')::numeric, 0) AS packing_charge
            FROM public.menu_items mi
            INNER JOIN public.menu_categories mc ON mc.id = mi.category_id
            LEFT JOIN public.kitchen_stations ks ON ks.id = mi.station_id
            WHERE mi.tenant_id = @tenantId
              AND (@categoryId IS NULL OR mi.category_id = @categoryId)
              AND (@includeArchived OR mi.archived_at IS NULL)
              AND (@dietaryType IS NULL OR mi.dietary_type = @dietaryType)
              AND (
                    @search IS NULL
                    OR mi.name ILIKE '%' || @search || '%'
                    OR (mi.short_code IS NOT NULL AND mi.short_code ILIKE '%' || @search || '%')
                  )
            ORDER BY mc.sort_order ASC, mi.name ASC;
            """;

        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        var rows = new List<MenuItemRow>();
        await using (var cmd = new NpgsqlCommand(sql, connection))
        {
            cmd.Parameters.AddWithValue("tenantId", tenantId);
            cmd.Parameters.Add(new NpgsqlParameter("categoryId", NpgsqlDbType.Uuid) { Value = (object?)categoryId ?? DBNull.Value });
            cmd.Parameters.AddWithValue("includeArchived", includeArchived);
            cmd.Parameters.Add(new NpgsqlParameter("dietaryType", NpgsqlDbType.Text) { Value = (object?)dietaryType ?? DBNull.Value });
            cmd.Parameters.Add(new NpgsqlParameter("search", NpgsqlDbType.Text) { Value = (object?)search ?? DBNull.Value });

            await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
            {
                rows.Add(ReadMenuItemRow(reader));
            }
        }

        if (rows.Count == 0)
        {
            return [];
        }

        var items = await HydrateMenuItemsAsync(connection, null, tenantId, rows, outletId, cancellationToken);
        if (!only86)
        {
            return items;
        }

        return items.Where(i => !i.EffectiveAvailable).ToList();
    }

    public async Task<MenuItemDto?> GetMenuItemByIdAsync(
        Guid tenantId,
        Guid itemId,
        CancellationToken cancellationToken = default)
    {
        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        return await LoadSingleMenuItemAsync(connection, null, tenantId, itemId, cancellationToken);
    }

    public async Task<bool> ShortCodeExistsAsync(
        Guid tenantId,
        string shortCode,
        Guid? excludeItemId = null,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            SELECT EXISTS (
                SELECT 1
                FROM public.menu_items
                WHERE tenant_id = @tenantId
                  AND short_code IS NOT NULL
                  AND lower(short_code) = lower(@shortCode)
                  AND archived_at IS NULL
                  AND (@excludeId IS NULL OR id <> @excludeId)
            );
            """;

        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var cmd = new NpgsqlCommand(sql, connection);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.AddWithValue("shortCode", shortCode);
        cmd.Parameters.Add(new NpgsqlParameter("excludeId", NpgsqlDbType.Uuid) { Value = (object?)excludeItemId ?? DBNull.Value });
        return await cmd.ExecuteScalarAsync(cancellationToken) is true;
    }

    public async Task<MenuItemDto> CreateMenuItemAsync(
        Guid tenantId,
        UpsertMenuItemRequest request,
        CancellationToken cancellationToken = default)
    {
        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var tx = await connection.BeginNamedTransactionAsync(cancellationToken);
        await CatalogTransactionLock.Acquire(connection, tx, tenantId, cancellationToken);

        const string insertSql = """
            INSERT INTO public.menu_items (
                tenant_id, category_id, station_id, name, short_code, description, image_url,
                dietary_type, is_bestseller, is_available, base_price, cost_price, prep_time_minutes, tax_category
            )
            VALUES (
                @tenantId, @categoryId, @stationId, @name, @shortCode, @description, @imageUrl,
                @dietaryType, @isBestseller, @isAvailable, @basePrice, @costPrice, @prepTimeMinutes, @taxCategory
            )
            RETURNING id;
            """;

        Guid itemId;
        await using (var cmd = new NpgsqlCommand(insertSql, connection, tx))
        {
            cmd.Parameters.AddWithValue("tenantId", tenantId);
            BindMenuItemParams(cmd, request);
            itemId = (Guid)(await cmd.ExecuteScalarAsync(cancellationToken))!;
        }

        await SaveOpenPriceAsync(connection, tx, tenantId, itemId, request.IsOpenPrice, cancellationToken);
        await SaveExtrasAsync(connection, tx, tenantId, itemId, request, cancellationToken);
        await ReplaceVariantsAndModifiersAsync(connection, tx, tenantId, itemId, request, cancellationToken);
        await SaveOrderPricesAsync(connection, tx, tenantId, itemId, request, cancellationToken);
        await SaveTimedMenusAsync(connection, tx, tenantId, itemId, request.TimedMenuIds, cancellationToken);
        await tx.CommitAsync(cancellationToken);

        return (await LoadSingleMenuItemAsync(connection, null, tenantId, itemId, cancellationToken))!;
    }

    public async Task<MenuItemDto?> UpdateMenuItemAsync(
        Guid tenantId,
        Guid itemId,
        UpsertMenuItemRequest request,
        CancellationToken cancellationToken = default)
    {
        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var tx = await connection.BeginNamedTransactionAsync(cancellationToken);
        await CatalogTransactionLock.Acquire(connection, tx, tenantId, cancellationToken);

        await UpdateDishAsync(connection, tx, tenantId, itemId, request, cancellationToken);
        await tx.CommitAsync(cancellationToken);

        return await LoadSingleMenuItemAsync(connection, null, tenantId, itemId, cancellationToken);
    }

    /// <summary>Saves one dish inside the caller's transaction and catalog lock. Throws CatalogIdentityException when it changed since it was read.</summary>
    private static async Task UpdateDishAsync(
        NpgsqlConnection connection, NpgsqlTransaction tx, Guid tenantId, Guid itemId, UpsertMenuItemRequest request, CancellationToken cancellationToken)
    {
        if(request.ExpectedUpdatedAt is null)throw new CatalogIdentityException();
        const string updateSql = """
            UPDATE public.menu_items
            SET category_id = @categoryId,
                station_id = @stationId,
                name = @name,
                short_code = @shortCode,
                description = @description,
                image_url = @imageUrl,
                dietary_type = @dietaryType,
                is_bestseller = @isBestseller,
                is_available = @isAvailable,
                base_price = @basePrice,
                cost_price = @costPrice,
                prep_time_minutes = @prepTimeMinutes,
                tax_category = @taxCategory,
                updated_at = clock_timestamp()
            WHERE id = @itemId AND tenant_id = @tenantId AND updated_at = @expected;
            """;

        int affected;
        await using (var cmd = new NpgsqlCommand(updateSql, connection, tx))
        {
            cmd.Parameters.AddWithValue("itemId", itemId);
            cmd.Parameters.AddWithValue("tenantId", tenantId);
            cmd.Parameters.AddWithValue("expected",request.ExpectedUpdatedAt.Value);
            BindMenuItemParams(cmd, request);
            affected = await cmd.ExecuteNonQueryAsync(cancellationToken);
        }

        if (affected == 0)
        {
            throw new CatalogIdentityException();
        }

        await SaveOpenPriceAsync(connection, tx, tenantId, itemId, request.IsOpenPrice, cancellationToken);
        await SaveExtrasAsync(connection, tx, tenantId, itemId, request, cancellationToken);
        await ReplaceVariantsAndModifiersAsync(connection, tx, tenantId, itemId, request, cancellationToken);
        await SaveOrderPricesAsync(connection, tx, tenantId, itemId, request, cancellationToken);
        await SaveTimedMenusAsync(connection, tx, tenantId, itemId, request.TimedMenuIds, cancellationToken);
    }

    public async Task<MenuItemDto?> SetMenuItemArchivedAsync(
        Guid tenantId,
        Guid itemId,
        bool archived,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            UPDATE public.menu_items
            SET archived_at = CASE WHEN @archived THEN now() ELSE NULL END,
                is_available = CASE WHEN @archived THEN false WHEN archived_at IS NOT NULL THEN true ELSE is_available END,
                updated_at = now()
            WHERE id = @itemId AND tenant_id = @tenantId;
            """;

        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var tx = await connection.BeginNamedTransactionAsync(cancellationToken);
        await CatalogTransactionLock.Acquire(connection, tx, tenantId, cancellationToken);
        await using (var cmd = new NpgsqlCommand(sql, connection, tx))
        {
            cmd.Parameters.AddWithValue("itemId", itemId);
            cmd.Parameters.AddWithValue("tenantId", tenantId);
            cmd.Parameters.AddWithValue("archived", archived);
            if (await cmd.ExecuteNonQueryAsync(cancellationToken) == 0)
            {
                return null;
            }
        }

        await tx.CommitAsync(cancellationToken);
        return await LoadSingleMenuItemAsync(connection, null, tenantId, itemId, cancellationToken);
    }

    public async Task<bool> MenuItemHasDependenciesAsync(
        Guid tenantId,
        Guid itemId,
        CancellationToken cancellationToken = default)
    {
        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);

        foreach (var table in new[] { "public.menu_item_recipes", "public.restaurant_order_items" })
        {
            var sql = $"SELECT EXISTS (SELECT 1 FROM {table} WHERE tenant_id = @tenantId AND menu_item_id = @itemId);";
            try
            {
                await using var cmd = new NpgsqlCommand(sql, connection);
                cmd.Parameters.AddWithValue("tenantId", tenantId);
                cmd.Parameters.AddWithValue("itemId", itemId);
                if (await cmd.ExecuteScalarAsync(cancellationToken) is true) return true;
            }
            catch (PostgresException ex) when (ex.SqlState == "42P01")
            {
                // Table does not exist in isolated database environments.
            }
        }

        return false;
    }

    public async Task<bool> DeleteMenuItemAsync(
        Guid tenantId,
        Guid itemId,
        CancellationToken cancellationToken = default)
    {
        const string sql = "DELETE FROM public.menu_items WHERE id = @itemId AND tenant_id = @tenantId;";
        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var tx = await connection.BeginNamedTransactionAsync(cancellationToken);
        await CatalogTransactionLock.Acquire(connection, tx, tenantId, cancellationToken);
        await using var cmd = new NpgsqlCommand(sql, connection, tx);
        cmd.Parameters.AddWithValue("itemId", itemId);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        var result = await cmd.ExecuteNonQueryAsync(cancellationToken) > 0;
        await tx.CommitAsync(cancellationToken);
        return result;
    }

    public async Task<OutletMenuItemOverrideDto> UpsertOutletMenuItemAsync(
        Guid tenantId,
        Guid outletId,
        Guid menuItemId,
        UpsertOutletMenuItemRequest request,
        Guid? actorUserId,
        CancellationToken cancellationToken = default)
    {
        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var tx = await connection.BeginNamedTransactionAsync(cancellationToken);
        await CatalogTransactionLock.Acquire(connection, tx, tenantId, cancellationToken);

        const string prevSql = """
            SELECT is_available
            FROM public.outlet_menu_items
            WHERE tenant_id = @tenantId AND outlet_id = @outletId AND menu_item_id = @menuItemId
            LIMIT 1;
            """;

        bool? prevAvail = null;
        await using (var prevCmd = new NpgsqlCommand(prevSql, connection, tx))
        {
            prevCmd.Parameters.AddWithValue("tenantId", tenantId);
            prevCmd.Parameters.AddWithValue("outletId", outletId);
            prevCmd.Parameters.AddWithValue("menuItemId", menuItemId);
            var raw = await prevCmd.ExecuteScalarAsync(cancellationToken);
            if (raw is bool b) prevAvail = b;
        }

        const string upsertSql = """
            INSERT INTO public.outlet_menu_items (
                tenant_id, outlet_id, menu_item_id, is_enabled, is_available, price_override, updated_by, updated_at
            )
            VALUES (
                @tenantId, @outletId, @menuItemId, @isEnabled, @isAvailable, @priceOverride, @updatedBy, now()
            )
            ON CONFLICT (tenant_id, outlet_id, menu_item_id) DO UPDATE SET
                is_enabled = EXCLUDED.is_enabled,
                is_available = EXCLUDED.is_available,
                price_override = EXCLUDED.price_override,
                updated_by = EXCLUDED.updated_by,
                updated_at = now()
            RETURNING id, tenant_id, outlet_id, menu_item_id, is_enabled, is_available, price_override, updated_by, updated_at;
            """;

        OutletMenuItemOverrideDto saved;
        await using (var cmd = new NpgsqlCommand(upsertSql, connection, tx))
        {
            cmd.Parameters.AddWithValue("tenantId", tenantId);
            cmd.Parameters.AddWithValue("outletId", outletId);
            cmd.Parameters.AddWithValue("menuItemId", menuItemId);
            cmd.Parameters.AddWithValue("isEnabled", request.IsEnabled);
            cmd.Parameters.AddWithValue("isAvailable", request.IsAvailable);
            cmd.Parameters.Add(new NpgsqlParameter("priceOverride", NpgsqlDbType.Numeric) { Value = (object?)request.PriceOverride ?? DBNull.Value });
            cmd.Parameters.Add(new NpgsqlParameter("updatedBy", NpgsqlDbType.Uuid) { Value = (object?)actorUserId ?? DBNull.Value });

            await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
            await reader.ReadAsync(cancellationToken);
            saved = ReadOutletOverride(reader);
        }

        if (prevAvail.HasValue && prevAvail.Value != request.IsAvailable)
        {
            await InsertAvailabilityLogAsync(
                connection, tx, tenantId, outletId, menuItemId, null,
                prevAvail.Value, request.IsAvailable, request.Reason, actorUserId, cancellationToken);
        }

        await tx.CommitAsync(cancellationToken);
        return saved;
    }

    public async Task<MenuResult<MenuItemDto>> ToggleAvailabilityAsync(
        Guid tenantId,
        Guid menuItemId,
        ToggleMenuAvailabilityRequest request,
        Guid? actorUserId,
        CancellationToken cancellationToken = default)
    {
        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var tx = await connection.BeginNamedTransactionAsync(cancellationToken);
        await CatalogTransactionLock.Acquire(connection, tx, tenantId, cancellationToken);

        const string itemCheckSql = "SELECT is_available FROM public.menu_items WHERE id = @itemId AND tenant_id = @tenantId LIMIT 1;";
        bool? currentItemAvailable = null;
        await using (var chk = new NpgsqlCommand(itemCheckSql, connection, tx))
        {
            chk.Parameters.AddWithValue("itemId", menuItemId);
            chk.Parameters.AddWithValue("tenantId", tenantId);
            var raw = await chk.ExecuteScalarAsync(cancellationToken);
            if (raw is bool b) currentItemAvailable = b;
        }

        if (currentItemAvailable is null)
        {
            return new MenuResult<MenuItemDto>(false, 404, "Menu item not found.");
        }

        bool previousAvailable;

        if (request.VariantId is Guid variantId)
        {
            const string variantSql = """
                SELECT is_available FROM public.menu_item_variants
                WHERE id = @variantId AND menu_item_id = @itemId AND tenant_id = @tenantId
                LIMIT 1;
                """;
            await using var vChk = new NpgsqlCommand(variantSql, connection, tx);
            vChk.Parameters.AddWithValue("variantId", variantId);
            vChk.Parameters.AddWithValue("itemId", menuItemId);
            vChk.Parameters.AddWithValue("tenantId", tenantId);
            var rawVar = await vChk.ExecuteScalarAsync(cancellationToken);
            if (rawVar is not bool prevVar)
            {
                return new MenuResult<MenuItemDto>(false, 404, "Variant not found.");
            }

            previousAvailable = prevVar;
            const string updVarSql = """
                UPDATE public.menu_item_variants
                SET is_available = @newAvail, updated_at = now()
                WHERE id = @variantId AND tenant_id = @tenantId;
                """;
            await using var upd = new NpgsqlCommand(updVarSql, connection, tx);
            upd.Parameters.AddWithValue("newAvail", request.IsAvailable);
            upd.Parameters.AddWithValue("variantId", variantId);
            upd.Parameters.AddWithValue("tenantId", tenantId);
            await upd.ExecuteNonQueryAsync(cancellationToken);
        }
        else if (request.OutletId is Guid outletId)
        {
            const string outletCheckSql = """
                SELECT is_available FROM public.outlet_menu_items
                WHERE tenant_id = @tenantId AND outlet_id = @outletId AND menu_item_id = @itemId
                LIMIT 1;
                """;
            await using (var oChk = new NpgsqlCommand(outletCheckSql, connection, tx))
            {
                oChk.Parameters.AddWithValue("tenantId", tenantId);
                oChk.Parameters.AddWithValue("outletId", outletId);
                oChk.Parameters.AddWithValue("itemId", menuItemId);
                var rawOut = await oChk.ExecuteScalarAsync(cancellationToken);
                previousAvailable = rawOut is bool b ? b : currentItemAvailable.Value;
            }

            const string upsertOutletAvailSql = """
                INSERT INTO public.outlet_menu_items (tenant_id, outlet_id, menu_item_id, is_enabled, is_available, updated_by, updated_at)
                VALUES (@tenantId, @outletId, @itemId, true, @newAvail, @updatedBy, now())
                ON CONFLICT (tenant_id, outlet_id, menu_item_id) DO UPDATE SET
                    is_available = EXCLUDED.is_available,
                    updated_by = EXCLUDED.updated_by,
                    updated_at = now();
                """;
            await using var uCmd = new NpgsqlCommand(upsertOutletAvailSql, connection, tx);
            uCmd.Parameters.AddWithValue("tenantId", tenantId);
            uCmd.Parameters.AddWithValue("outletId", outletId);
            uCmd.Parameters.AddWithValue("itemId", menuItemId);
            uCmd.Parameters.AddWithValue("newAvail", request.IsAvailable);
            uCmd.Parameters.Add(new NpgsqlParameter("updatedBy", NpgsqlDbType.Uuid) { Value = (object?)actorUserId ?? DBNull.Value });
            await uCmd.ExecuteNonQueryAsync(cancellationToken);
        }
        else
        {
            previousAvailable = currentItemAvailable.Value;
            const string updItemSql = """
                UPDATE public.menu_items
                SET is_available = @newAvail, updated_at = now()
                WHERE id = @itemId AND tenant_id = @tenantId;
                """;
            await using var uCmd = new NpgsqlCommand(updItemSql, connection, tx);
            uCmd.Parameters.AddWithValue("newAvail", request.IsAvailable);
            uCmd.Parameters.AddWithValue("itemId", menuItemId);
            uCmd.Parameters.AddWithValue("tenantId", tenantId);
            await uCmd.ExecuteNonQueryAsync(cancellationToken);
        }

        if (request.VariantId is null)
        {
            await SaveStockReturnAsync(connection, tx, tenantId, menuItemId, request.OutletId, request.Until, cancellationToken);
        }

        await InsertAvailabilityLogAsync(
            connection, tx, tenantId, request.OutletId, menuItemId, request.VariantId,
            previousAvailable, request.IsAvailable, request.Reason, actorUserId, cancellationToken);

        await tx.CommitAsync(cancellationToken);
        var updated = await LoadSingleMenuItemAsync(connection, null, tenantId, menuItemId, cancellationToken);
        return new MenuResult<MenuItemDto>(true, 200, Data: updated);
    }

    public async Task<IReadOnlyList<MenuAvailabilityLogDto>> GetAvailabilityLogsAsync(
        Guid tenantId,
        Guid menuItemId,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            SELECT id, tenant_id, outlet_id, menu_item_id, variant_id, previous_available, new_available, reason, changed_by, changed_at
            FROM public.menu_availability_logs
            WHERE tenant_id = @tenantId AND menu_item_id = @itemId
            ORDER BY changed_at DESC
            LIMIT 100;
            """;

        var list = new List<MenuAvailabilityLogDto>();
        await using var connection = await _connectionFactory.OpenConnectionAsync(cancellationToken);
        await using var cmd = new NpgsqlCommand(sql, connection);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.AddWithValue("itemId", menuItemId);

        await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
        {
            list.Add(new MenuAvailabilityLogDto(
                Id: reader.GetGuid(0),
                TenantId: reader.GetGuid(1),
                OutletId: reader.IsDBNull(2) ? null : reader.GetGuid(2),
                MenuItemId: reader.GetGuid(3),
                VariantId: reader.IsDBNull(4) ? null : reader.GetGuid(4),
                PreviousAvailable: reader.GetBoolean(5),
                NewAvailable: reader.GetBoolean(6),
                Reason: reader.IsDBNull(7) ? null : reader.GetString(7),
                ChangedBy: reader.IsDBNull(8) ? null : reader.GetGuid(8),
                ChangedAt: reader.GetFieldValue<DateTimeOffset>(9)));
        }

        return list;
    }

    private static async Task InsertAvailabilityLogAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction tx,
        Guid tenantId,
        Guid? outletId,
        Guid menuItemId,
        Guid? variantId,
        bool previousAvailable,
        bool newAvailable,
        string? reason,
        Guid? changedBy,
        CancellationToken cancellationToken)
    {
        const string sql = """
            INSERT INTO public.menu_availability_logs (
                tenant_id, outlet_id, menu_item_id, variant_id, previous_available, new_available, reason, changed_by
            )
            VALUES (
                @tenantId, @outletId, @menuItemId, @variantId, @prev, @next, @reason, @changedBy
            );
            """;

        await using var cmd = new NpgsqlCommand(sql, connection, tx);
        cmd.Parameters.AddWithValue("tenantId", tenantId);
        cmd.Parameters.Add(new NpgsqlParameter("outletId", NpgsqlDbType.Uuid) { Value = (object?)outletId ?? DBNull.Value });
        cmd.Parameters.AddWithValue("menuItemId", menuItemId);
        cmd.Parameters.Add(new NpgsqlParameter("variantId", NpgsqlDbType.Uuid) { Value = (object?)variantId ?? DBNull.Value });
        cmd.Parameters.AddWithValue("prev", previousAvailable);
        cmd.Parameters.AddWithValue("next", newAvailable);
        cmd.Parameters.AddWithValue("reason", (object?)reason ?? DBNull.Value);
        cmd.Parameters.Add(new NpgsqlParameter("changedBy", NpgsqlDbType.Uuid) { Value = (object?)changedBy ?? DBNull.Value });
        await cmd.ExecuteNonQueryAsync(cancellationToken);
    }

    private static async Task ReplaceVariantsAndModifiersAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction tx,
        Guid tenantId,
        Guid itemId,
        UpsertMenuItemRequest request,
        CancellationToken cancellationToken)
    {
        // Validate supplied identities against the exact parent before changing children.
        async Task Check(string table,string parent,Guid parentId,Guid? id)
        {
            if(id is null)return;
            await using var cmd=new NpgsqlCommand($"SELECT 1 FROM public.{table} WHERE id=@id AND tenant_id=@tenant AND {parent}=@parent",connection,tx);
            cmd.Parameters.AddWithValue("id",id.Value);cmd.Parameters.AddWithValue("tenant",tenantId);cmd.Parameters.AddWithValue("parent",parentId);
            if(await cmd.ExecuteScalarAsync(cancellationToken) is null)throw new CatalogIdentityException();
        }
        async Task Prune(string table,string parent,Guid parentId,Guid[] keep)
        {
            await using var cmd=new NpgsqlCommand($"SELECT id FROM public.{table} WHERE tenant_id=@tenant AND {parent}=@parent AND NOT(id=ANY(@keep))",connection,tx);
            cmd.Parameters.AddWithValue("tenant",tenantId);cmd.Parameters.AddWithValue("parent",parentId);cmd.Parameters.AddWithValue("keep",keep);
            var removed=new List<Guid>();
            await using(var rd=await cmd.ExecuteReaderAsync(cancellationToken))
                while(await rd.ReadAsync(cancellationToken))removed.Add(rd.GetGuid(0));
            if(removed.Any(id=>!(request.DeleteChildIds??[]).Contains(id)))throw new CatalogIdentityException();
            if(removed.Count==0)return;
            await using var del=new NpgsqlCommand($"DELETE FROM public.{table} WHERE tenant_id=@tenant AND {parent}=@parent AND id=ANY(@removed)",connection,tx);
            del.Parameters.AddWithValue("tenant",tenantId);del.Parameters.AddWithValue("parent",parentId);del.Parameters.AddWithValue("removed",removed.ToArray());
            try{await del.ExecuteNonQueryAsync(cancellationToken);}
            catch(PostgresException ex) when(ex.SqlState==PostgresErrorCodes.ForeignKeyViolation&&ex.TableName=="menu_combo_items"){throw new UsedInComboException();}
        }
        var variants=request.Variants??[];
        var groups=request.ModifierGroups??[];
        var ids=variants.Select(v=>v.Id).Concat(groups.Select(g=>g.Id)).Concat(groups.SelectMany(g=>(g.Options??[]).Select(o=>o.Id))).Where(id=>id.HasValue).Select(id=>id!.Value).ToArray();
        if(ids.Contains(Guid.Empty)||ids.Distinct().Count()!=ids.Length)throw new CatalogIdentityException();
        foreach(var v in variants)await Check("menu_item_variants","menu_item_id",itemId,v.Id);
        foreach(var g in groups){
            await Check("modifier_groups","menu_item_id",itemId,g.Id);
            foreach(var o in g.Options??[]){
                if(o.Id.HasValue&&!g.Id.HasValue)throw new CatalogIdentityException();
                if(g.Id.HasValue)await Check("modifier_options","modifier_group_id",g.Id.Value,o.Id);
            }
        }
        var extras = await MenuExtrasSql.ForAsync(connection, tx, cancellationToken);
        await Prune("menu_item_variants","menu_item_id",itemId,variants.Where(v=>v.Id.HasValue).Select(v=>v.Id!.Value).ToArray());
        await Prune("modifier_groups","menu_item_id",itemId,groups.Where(g=>g.Id.HasValue).Select(g=>g.Id!.Value).ToArray());
        // Two variants can trade names in one save. The one whose new name is still taken steps aside first.
        const string stepAsideSql = """
            UPDATE public.menu_item_variants v SET name = v.id::text
            FROM unnest(@ids, @names) AS wanted(id, name)
            WHERE v.id = wanted.id AND v.tenant_id = @tenantId AND v.menu_item_id = @itemId
              AND EXISTS (SELECT 1 FROM public.menu_item_variants other
                          WHERE other.menu_item_id = v.menu_item_id AND other.id <> v.id AND lower(other.name) = lower(wanted.name));
            """;
        var kept = variants.Where(v => v.Id.HasValue).ToArray();
        await using (var stepAside = new NpgsqlCommand(stepAsideSql, connection, tx))
        {
            stepAside.Parameters.AddWithValue("tenantId", tenantId);
            stepAside.Parameters.AddWithValue("itemId", itemId);
            stepAside.Parameters.AddWithValue("ids", kept.Select(v => v.Id!.Value).ToArray());
            stepAside.Parameters.AddWithValue("names", kept.Select(v => v.Name).ToArray());
            await stepAside.ExecuteNonQueryAsync(cancellationToken);
        }

        const string insertVariantSql = """
            INSERT INTO public.menu_item_variants (tenant_id, menu_item_id, name, price, cost_price, sku, sort_order, is_available)
            VALUES (@tenantId, @itemId, @name, @price, @costPrice, @sku, @sortOrder, @isAvailable);
            """;
        foreach (var v in request.Variants ?? [])
        {
            await using var vCmd = new NpgsqlCommand(v.Id.HasValue ? "UPDATE public.menu_item_variants SET name=@name,price=@price,cost_price=@costPrice,sku=@sku,sort_order=@sortOrder,is_available=@isAvailable WHERE id=@id AND tenant_id=@tenantId AND menu_item_id=@itemId" : insertVariantSql, connection, tx);
            if (v.Id.HasValue) vCmd.Parameters.AddWithValue("id", v.Id.Value);
            vCmd.Parameters.AddWithValue("tenantId", tenantId);
            vCmd.Parameters.AddWithValue("itemId", itemId);
            vCmd.Parameters.AddWithValue("name", v.Name);
            vCmd.Parameters.AddWithValue("price", v.Price);
            vCmd.Parameters.AddWithValue("costPrice", v.CostPrice);
            vCmd.Parameters.AddWithValue("sku", (object?)v.Sku ?? DBNull.Value);
            vCmd.Parameters.AddWithValue("sortOrder", v.SortOrder);
            vCmd.Parameters.AddWithValue("isAvailable", v.IsAvailable);
            await vCmd.ExecuteNonQueryAsync(cancellationToken);
        }

        const string insertGroupSql = """
            INSERT INTO public.modifier_groups (tenant_id, menu_item_id, name, min_selections, max_selections, sort_order)
            VALUES (@tenantId, @itemId, @name, @minSel, @maxSel, @sortOrder)
            RETURNING id;
            """;
        const string insertOptionSql = """
            INSERT INTO public.modifier_options (tenant_id, modifier_group_id, name, price, dietary_type, is_available, sort_order)
            VALUES (@tenantId, @groupId, @name, @price, @diet, @isAvailable, @sortOrder);
            """;

        foreach (var g in request.ModifierGroups ?? [])
        {
            if (g.SharedGroupId is Guid sharedGroupId)
            {
                await SaveSharedGroupOnDishAsync(connection, tx, extras, tenantId, itemId, g, sharedGroupId, cancellationToken);
                continue;
            }

            Guid groupId;
            await using (var gCmd = new NpgsqlCommand(g.Id.HasValue ? "UPDATE public.modifier_groups SET name=@name,min_selections=@minSel,max_selections=@maxSel,sort_order=@sortOrder WHERE id=@id AND tenant_id=@tenantId AND menu_item_id=@itemId RETURNING id" : insertGroupSql, connection, tx))
            {
                if(g.Id.HasValue)gCmd.Parameters.AddWithValue("id",g.Id.Value);
                gCmd.Parameters.AddWithValue("tenantId", tenantId);
                gCmd.Parameters.AddWithValue("itemId", itemId);
                gCmd.Parameters.AddWithValue("name", g.Name);
                gCmd.Parameters.AddWithValue("minSel", g.MinSelections);
                gCmd.Parameters.AddWithValue("maxSel", g.MaxSelections);
                gCmd.Parameters.AddWithValue("sortOrder", g.SortOrder);
                groupId = (Guid)(await gCmd.ExecuteScalarAsync(cancellationToken))!;
            }
            if (extras.Applied && g.Id.HasValue) await MakeOwnGroupAsync(connection, tx, groupId, cancellationToken);

            await Prune("modifier_options","modifier_group_id",groupId,(g.Options??[]).Where(o=>o.Id.HasValue).Select(o=>o.Id!.Value).ToArray());
            foreach (var o in g.Options ?? [])
            {
                await using var oCmd = new NpgsqlCommand(o.Id.HasValue ? "UPDATE public.modifier_options SET name=@name,price=@price,dietary_type=@diet,is_available=@isAvailable,sort_order=@sortOrder WHERE id=@id AND tenant_id=@tenantId AND modifier_group_id=@groupId" : insertOptionSql, connection, tx);
                if(o.Id.HasValue)oCmd.Parameters.AddWithValue("id",o.Id.Value);
                oCmd.Parameters.AddWithValue("tenantId", tenantId);
                oCmd.Parameters.AddWithValue("groupId", groupId);
                oCmd.Parameters.AddWithValue("name", o.Name);
                oCmd.Parameters.AddWithValue("price", o.Price);
                oCmd.Parameters.AddWithValue("diet", o.DietaryType);
                oCmd.Parameters.AddWithValue("isAvailable", o.IsAvailable);
                oCmd.Parameters.AddWithValue("sortOrder", o.SortOrder);
                await oCmd.ExecuteNonQueryAsync(cancellationToken);
            }
        }
    }

    private static async Task<MenuItemDto?> LoadSingleMenuItemAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction? tx,
        Guid tenantId,
        Guid itemId,
        CancellationToken cancellationToken)
    {
        const string sql = """
            SELECT
                mi.id, mi.tenant_id, mi.category_id, mc.name AS category_name,
                mi.station_id, ks.name AS station_name,
                mi.name, mi.short_code, mi.description, mi.image_url, mi.dietary_type,
                mi.is_bestseller, mi.is_available, mi.base_price, mi.cost_price,
                mi.prep_time_minutes, mi.tax_category, mi.archived_at, mi.created_at, mi.updated_at,
                coalesce((to_jsonb(mi)->>'is_open_price')::boolean, false) AS is_open_price,
                to_jsonb(mi)->>'hsn_code' AS hsn_code, coalesce((to_jsonb(mi)->>'packing_charge')::numeric, 0) AS packing_charge
            FROM public.menu_items mi
            INNER JOIN public.menu_categories mc ON mc.id = mi.category_id
            LEFT JOIN public.kitchen_stations ks ON ks.id = mi.station_id
            WHERE mi.tenant_id = @tenantId AND mi.id = @itemId
            LIMIT 1;
            """;

        MenuItemRow? row = null;
        await using (var cmd = new NpgsqlCommand(sql, connection, tx))
        {
            cmd.Parameters.AddWithValue("tenantId", tenantId);
            cmd.Parameters.AddWithValue("itemId", itemId);
            await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
            if (await reader.ReadAsync(cancellationToken))
            {
                row = ReadMenuItemRow(reader);
            }
        }

        if (row is null) return null;
        var hydrated = await HydrateMenuItemsAsync(connection, tx, tenantId, [row], null, cancellationToken);
        return hydrated[0];
    }

    private static async Task<IReadOnlyList<MenuItemDto>> HydrateMenuItemsAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction? tx,
        Guid tenantId,
        IReadOnlyList<MenuItemRow> rows,
        Guid? outletIdFilter,
        CancellationToken cancellationToken)
    {
        var itemIds = rows.Select(r => r.Id).ToArray();

        // Variants
        const string varSql = """
            SELECT id, tenant_id, menu_item_id, name, price, cost_price, sku, sort_order, is_available
            FROM public.menu_item_variants
            WHERE tenant_id = @tenantId AND menu_item_id = ANY(@itemIds)
            ORDER BY sort_order ASC, name ASC;
            """;
        var variantsByItem = new Dictionary<Guid, List<MenuItemVariantDto>>();
        await using (var cmd = new NpgsqlCommand(varSql, connection, tx))
        {
            cmd.Parameters.AddWithValue("tenantId", tenantId);
            cmd.Parameters.AddWithValue("itemIds", itemIds);
            await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
            {
                var itemId = reader.GetGuid(2);
                if (!variantsByItem.TryGetValue(itemId, out var list))
                {
                    list = [];
                    variantsByItem[itemId] = list;
                }
                list.Add(new MenuItemVariantDto(
                    reader.GetGuid(0),
                    reader.GetGuid(1),
                    itemId,
                    reader.GetString(3),
                    reader.GetDecimal(4),
                    reader.GetDecimal(5),
                    reader.IsDBNull(6) ? null : reader.GetString(6),
                    reader.GetInt32(7),
                    reader.GetBoolean(8)));
            }
        }

        // Modifier Groups
        const string grpSql = """
            SELECT g.id, g.tenant_id, g.menu_item_id, g.name, g.min_selections, g.max_selections, g.sort_order,
                   (to_jsonb(g)->>'shared_group_id')::uuid
            FROM public.modifier_groups g
            WHERE g.tenant_id = @tenantId AND g.menu_item_id = ANY(@itemIds)
            ORDER BY sort_order ASC, name ASC;
            """;
        var rawGroups = new List<(Guid Id, Guid TenantId, Guid MenuItemId, string Name, int Min, int Max, int Sort, Guid? Shared)>();
        await using (var cmd = new NpgsqlCommand(grpSql, connection, tx))
        {
            cmd.Parameters.AddWithValue("tenantId", tenantId);
            cmd.Parameters.AddWithValue("itemIds", itemIds);
            await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
            {
                rawGroups.Add((
                    reader.GetGuid(0),
                    reader.GetGuid(1),
                    reader.GetGuid(2),
                    reader.GetString(3),
                    reader.GetInt32(4),
                    reader.GetInt32(5),
                    reader.GetInt32(6),
                    reader.IsDBNull(7) ? null : reader.GetGuid(7)));
            }
        }

        var optionsByGroup = new Dictionary<Guid, List<ModifierOptionDto>>();
        if (rawGroups.Count > 0)
        {
            var groupIds = rawGroups.Select(g => g.Id).ToArray();
            const string optSql = """
                SELECT id, tenant_id, modifier_group_id, name, price, dietary_type, is_available, sort_order
                FROM public.modifier_options
                WHERE tenant_id = @tenantId AND modifier_group_id = ANY(@groupIds)
                ORDER BY sort_order ASC, name ASC;
                """;
            await using var cmd = new NpgsqlCommand(optSql, connection, tx);
            cmd.Parameters.AddWithValue("tenantId", tenantId);
            cmd.Parameters.AddWithValue("groupIds", groupIds);
            await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
            {
                var grpId = reader.GetGuid(2);
                if (!optionsByGroup.TryGetValue(grpId, out var list))
                {
                    list = [];
                    optionsByGroup[grpId] = list;
                }
                list.Add(new ModifierOptionDto(
                    reader.GetGuid(0),
                    reader.GetGuid(1),
                    grpId,
                    reader.GetString(3),
                    reader.GetDecimal(4),
                    reader.GetString(5),
                    reader.GetBoolean(6),
                    reader.GetInt32(7)));
            }
        }

        var groupsByItem = new Dictionary<Guid, List<ModifierGroupDto>>();
        foreach (var g in rawGroups)
        {
            if (!groupsByItem.TryGetValue(g.MenuItemId, out var list))
            {
                list = [];
                groupsByItem[g.MenuItemId] = list;
            }
            list.Add(new ModifierGroupDto(
                g.Id,
                g.TenantId,
                g.MenuItemId,
                g.Name,
                g.Min,
                g.Max,
                g.Sort,
                optionsByGroup.GetValueOrDefault(g.Id, []),
                g.Shared));
        }

        // Outlet Overrides
        const string ovSql = """
            SELECT id, tenant_id, outlet_id, menu_item_id, is_enabled, is_available, price_override, updated_by, updated_at
            FROM public.outlet_menu_items
            WHERE tenant_id = @tenantId
              AND menu_item_id = ANY(@itemIds)
              AND (@outletId IS NULL OR outlet_id = @outletId);
            """;
        var overridesByItem = new Dictionary<Guid, List<OutletMenuItemOverrideDto>>();
        await using (var cmd = new NpgsqlCommand(ovSql, connection, tx))
        {
            cmd.Parameters.AddWithValue("tenantId", tenantId);
            cmd.Parameters.AddWithValue("itemIds", itemIds);
            cmd.Parameters.Add(new NpgsqlParameter("outletId", NpgsqlDbType.Uuid) { Value = (object?)outletIdFilter ?? DBNull.Value });
            await using var reader = await cmd.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
            {
                var ov = ReadOutletOverride(reader);
                if (!overridesByItem.TryGetValue(ov.MenuItemId, out var list))
                {
                    list = [];
                    overridesByItem[ov.MenuItemId] = list;
                }
                list.Add(ov);
            }
        }

        var combos = await LoadComboItemsAsync(connection, tx, tenantId, itemIds, cancellationToken);
        var links = await LoadLinksAsync(connection, tx, tenantId, itemIds, cancellationToken);

        return rows.Select(r =>
        {
            var overrides = overridesByItem.GetValueOrDefault(r.Id, []);
            var ov = outletIdFilter is Guid oid ? overrides.FirstOrDefault(o => o.OutletId == oid) : null;
            var effectivePrice = ov?.PriceOverride ?? r.BasePrice;
            var effectiveAvailable = r.IsAvailable && (ov is null || (ov.IsEnabled && ov.IsAvailable));

            return new MenuItemDto(
                r.Id, r.TenantId, r.CategoryId, r.CategoryName, r.StationId, r.StationName,
                r.Name, r.ShortCode, r.Description, r.ImageUrl, r.DietaryType,
                r.IsBestseller, r.IsAvailable, r.BasePrice, r.CostPrice, r.PrepTimeMinutes,
                r.TaxCategory, r.ArchivedAt, r.CreatedAt, r.UpdatedAt,
                variantsByItem.GetValueOrDefault(r.Id, []).Select(v => v with { OrderPrices = links.Prices[(r.Id, v.Id)].ToArray() }).ToArray(),
                groupsByItem.GetValueOrDefault(r.Id, []),
                overrides,
                effectivePrice,
                effectiveAvailable,
                r.IsOpenPrice,
                r.HsnCode,
                r.PackingCharge,
                combos.GetValueOrDefault(r.Id, []),
                links.Prices[(r.Id, null)].ToArray(),
                links.TimedMenus[r.Id].ToArray(),
                // Sold out everywhere comes first: an outlet cannot sell the dish before that ends.
                links.Returns[r.Id].Where(back => back.Outlet is null || back.Outlet == outletIdFilter)
                    .OrderBy(back => back.Outlet is not null).Select(back => (DateTimeOffset?)back.At).FirstOrDefault());
        }).ToList();
    }

    /// <summary>
    /// Saves the open price setting only when it changes. Reads go through to_jsonb, so a database without the open price
    /// update keeps saving ordinary dishes.
    /// </summary>
    private static async Task SaveOpenPriceAsync(
        NpgsqlConnection connection, NpgsqlTransaction tx, Guid tenantId, Guid itemId, bool? isOpenPrice, CancellationToken cancellationToken)
    {
        if (isOpenPrice is not bool wanted) return;
        await using (var read = new NpgsqlCommand(
            "SELECT coalesce((to_jsonb(mi)->>'is_open_price')::boolean, false) FROM public.menu_items mi WHERE mi.id = @itemId AND mi.tenant_id = @tenantId",
            connection, tx))
        {
            read.Parameters.AddWithValue("itemId", itemId);
            read.Parameters.AddWithValue("tenantId", tenantId);
            if (await read.ExecuteScalarAsync(cancellationToken) is bool saved && saved == wanted) return;
        }

        await using var write = new NpgsqlCommand(
            "UPDATE public.menu_items SET is_open_price = @wanted WHERE id = @itemId AND tenant_id = @tenantId", connection, tx);
        write.Parameters.AddWithValue("wanted", wanted);
        write.Parameters.AddWithValue("itemId", itemId);
        write.Parameters.AddWithValue("tenantId", tenantId);
        try
        {
            await write.ExecuteNonQueryAsync(cancellationToken);
        }
        catch (PostgresException ex) when (ex.SqlState == PostgresErrorCodes.UndefinedColumn)
        {
            throw new OpenPriceUnavailableException();
        }
    }

    private static void BindMenuItemParams(NpgsqlCommand cmd, UpsertMenuItemRequest request)
    {
        cmd.Parameters.AddWithValue("categoryId", request.CategoryId);
        cmd.Parameters.Add(new NpgsqlParameter("stationId", NpgsqlDbType.Uuid) { Value = (object?)request.StationId ?? DBNull.Value });
        cmd.Parameters.AddWithValue("name", request.Name);
        cmd.Parameters.AddWithValue("shortCode", (object?)request.ShortCode ?? DBNull.Value);
        cmd.Parameters.AddWithValue("description", (object?)request.Description ?? DBNull.Value);
        cmd.Parameters.AddWithValue("imageUrl", (object?)request.ImageUrl ?? DBNull.Value);
        cmd.Parameters.AddWithValue("dietaryType", request.DietaryType);
        cmd.Parameters.AddWithValue("isBestseller", request.IsBestseller);
        cmd.Parameters.AddWithValue("isAvailable", request.IsAvailable);
        cmd.Parameters.AddWithValue("basePrice", request.BasePrice);
        cmd.Parameters.AddWithValue("costPrice", request.CostPrice);
        cmd.Parameters.AddWithValue("prepTimeMinutes", request.PrepTimeMinutes);
        cmd.Parameters.AddWithValue("taxCategory", request.TaxCategory);
    }

    private static OutletDto ReadOutlet(NpgsqlDataReader reader) =>
        new(
            reader.GetGuid(0),
            reader.GetGuid(1),
            reader.GetString(2),
            reader.IsDBNull(3) ? null : reader.GetString(3),
            reader.GetBoolean(4),
            reader.GetFieldValue<DateTimeOffset>(5),
            reader.GetFieldValue<DateTimeOffset>(6));

    private static KitchenStationDto ReadKitchenStation(NpgsqlDataReader reader) =>
        new(
            reader.GetGuid(0),
            reader.GetGuid(1),
            reader.IsDBNull(2) ? null : reader.GetGuid(2),
            reader.GetString(3),
            reader.GetInt32(4),
            reader.GetBoolean(5),
            reader.GetFieldValue<DateTimeOffset>(6),
            reader.GetFieldValue<DateTimeOffset>(7));

    private static MenuCategoryDto ReadCategory(NpgsqlDataReader reader) =>
        new(
            reader.GetGuid(0),
            reader.GetGuid(1),
            reader.GetString(2),
            reader.GetString(3),
            reader.IsDBNull(4) ? null : reader.GetString(4),
            reader.GetInt32(5),
            reader.GetBoolean(6),
            reader.IsDBNull(7) ? null : reader.GetFieldValue<DateTimeOffset>(7),
            reader.GetFieldValue<DateTimeOffset>(8),
            reader.GetFieldValue<DateTimeOffset>(9));

    private static OutletMenuItemOverrideDto ReadOutletOverride(NpgsqlDataReader reader) =>
        new(
            reader.GetGuid(0),
            reader.GetGuid(1),
            reader.GetGuid(2),
            reader.GetGuid(3),
            reader.GetBoolean(4),
            reader.GetBoolean(5),
            reader.IsDBNull(6) ? null : reader.GetDecimal(6),
            reader.IsDBNull(7) ? null : reader.GetGuid(7),
            reader.GetFieldValue<DateTimeOffset>(8));

    private static MenuItemRow ReadMenuItemRow(NpgsqlDataReader reader) =>
        new(
            reader.GetGuid(0),
            reader.GetGuid(1),
            reader.GetGuid(2),
            reader.GetString(3),
            reader.IsDBNull(4) ? null : reader.GetGuid(4),
            reader.IsDBNull(5) ? null : reader.GetString(5),
            reader.GetString(6),
            reader.IsDBNull(7) ? null : reader.GetString(7),
            reader.IsDBNull(8) ? null : reader.GetString(8),
            reader.IsDBNull(9) ? null : reader.GetString(9),
            reader.GetString(10),
            reader.GetBoolean(11),
            reader.GetBoolean(12),
            reader.GetDecimal(13),
            reader.GetDecimal(14),
            reader.GetInt32(15),
            reader.GetString(16),
            reader.IsDBNull(17) ? null : reader.GetFieldValue<DateTimeOffset>(17),
            reader.GetFieldValue<DateTimeOffset>(18),
            reader.GetFieldValue<DateTimeOffset>(19),
            reader.GetBoolean(20),
            reader.IsDBNull(21) ? null : reader.GetString(21),
            reader.GetDecimal(22));

    private sealed record MenuItemRow(
        Guid Id, Guid TenantId, Guid CategoryId, string CategoryName, Guid? StationId, string? StationName,
        string Name, string? ShortCode, string? Description, string? ImageUrl, string DietaryType,
        bool IsBestseller, bool IsAvailable, decimal BasePrice, decimal CostPrice, int PrepTimeMinutes,
        string TaxCategory, DateTimeOffset? ArchivedAt, DateTimeOffset CreatedAt, DateTimeOffset UpdatedAt, bool IsOpenPrice,
        string? HsnCode, decimal PackingCharge);
}
