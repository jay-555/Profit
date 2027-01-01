using HospitalityOS.Application.Abstractions.Menu;
using HospitalityOS.Application.DTOs.Menu;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

/// <summary>Photos of dishes, and sold out dishes whose return time has come.</summary>
public sealed class MenuUpkeepRepository(IDbConnectionFactory connectionFactory) : IMenuPhotoRepository, IStockReturns
{
    /// <summary>Where the app serves a photo. menu_items.image_url holds this address.</summary>
    public const string PhotoPath = "/api/menu-photos/";

    public async Task<Guid> SaveAsync(Guid tenantId, MenuPhoto photo, CancellationToken cancellationToken = default)
    {
        await using var connection = await connectionFactory.OpenConnectionAsync(cancellationToken);
        if (!(await MenuExtrasSql.ForAsync(connection, null, cancellationToken)).OrderPricesApplied) throw new MenuOrderPricesUnavailableException();
        // The day leaves time to save the dish that a photo was just uploaded for.
        await using var save = new NpgsqlCommand("""
            WITH unused AS (
                DELETE FROM public.menu_photos photo WHERE photo.tenant_id = @tenantId AND photo.created_at < now() - interval '1 day'
                  AND NOT EXISTS (SELECT 1 FROM public.menu_items dish WHERE dish.tenant_id = @tenantId AND dish.image_url = @path || photo.id::text)
            )
            INSERT INTO public.menu_photos (tenant_id, content_type, content) VALUES (@tenantId, @type, @content) RETURNING id
            """, connection);
        save.Parameters.AddWithValue("tenantId", tenantId);
        save.Parameters.AddWithValue("path", PhotoPath);
        save.Parameters.AddWithValue("type", photo.ContentType);
        save.Parameters.AddWithValue("content", photo.Content);
        return (Guid)(await save.ExecuteScalarAsync(cancellationToken))!;
    }

    public async Task<MenuPhoto?> FindAsync(Guid id, CancellationToken cancellationToken = default)
    {
        await using var connection = await connectionFactory.OpenConnectionAsync(cancellationToken);
        if (!(await MenuExtrasSql.ForAsync(connection, null, cancellationToken)).OrderPricesApplied) return null;
        await using var find = new NpgsqlCommand("SELECT content_type, content FROM public.menu_photos WHERE id = @id", connection);
        find.Parameters.AddWithValue("id", id);
        await using var reader = await find.ExecuteReaderAsync(cancellationToken);
        return await reader.ReadAsync(cancellationToken) ? new(reader.GetString(0), reader.GetFieldValue<byte[]>(1)) : null;
    }

    public async Task<int> ReturnDueAsync(CancellationToken cancellationToken = default)
    {
        await using var connection = await connectionFactory.OpenConnectionAsync(cancellationToken);
        if (!(await MenuExtrasSql.ForAsync(connection, null, cancellationToken)).OrderPricesApplied) return 0;

        await using var tx = await connection.BeginTransactionAsync(cancellationToken);
        var due = new List<Guid>();
        await using (var find = new NpgsqlCommand("SELECT id FROM public.menu_stock_returns WHERE returns_at <= now() ORDER BY id LIMIT 500 FOR UPDATE SKIP LOCKED", connection, tx))
        await using (var reader = await find.ExecuteReaderAsync(cancellationToken))
            while (await reader.ReadAsync(cancellationToken)) due.Add(reader.GetGuid(0));
        if (due.Count == 0) return 0;

        // The history entry is written before the change, as for a change made by hand. An archived dish stays off the menu.
        await using var batch = new NpgsqlBatch(connection, tx);
        foreach (var sql in new[]
        {
            """
            INSERT INTO public.menu_availability_logs (tenant_id, outlet_id, menu_item_id, previous_available, new_available, reason)
            SELECT back.tenant_id, back.outlet_id, back.menu_item_id, false, true, 'Back in stock at the time set'
            FROM public.menu_stock_returns back JOIN public.menu_items dish ON dish.id = back.menu_item_id
            LEFT JOIN public.outlet_menu_items here ON here.menu_item_id = back.menu_item_id AND here.outlet_id = back.outlet_id
            WHERE back.id = ANY(@due) AND dish.archived_at IS NULL
              AND CASE WHEN back.outlet_id IS NULL THEN NOT dish.is_available ELSE NOT here.is_available END
            """,
            """
            UPDATE public.menu_items dish SET is_available = true, updated_at = clock_timestamp() FROM public.menu_stock_returns back
            WHERE back.id = ANY(@due) AND back.outlet_id IS NULL AND dish.id = back.menu_item_id AND NOT dish.is_available AND dish.archived_at IS NULL
            """,
            """
            UPDATE public.outlet_menu_items here SET is_available = true, updated_at = clock_timestamp() FROM public.menu_stock_returns back
            WHERE back.id = ANY(@due) AND here.outlet_id = back.outlet_id AND here.menu_item_id = back.menu_item_id AND NOT here.is_available
            """,
            "DELETE FROM public.menu_stock_returns WHERE id = ANY(@due)"
        })
        {
            var step = new NpgsqlBatchCommand(sql);
            step.Parameters.AddWithValue("due", due.ToArray());
            batch.BatchCommands.Add(step);
        }
        await batch.ExecuteNonQueryAsync(cancellationToken);
        await tx.CommitAsync(cancellationToken);
        return due.Count;
    }
}
