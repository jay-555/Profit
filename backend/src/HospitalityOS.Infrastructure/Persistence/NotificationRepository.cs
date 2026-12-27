using System.Text.Json;
using HospitalityOS.Application.Abstractions.Notifications;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

/// <summary>The alerts the database records. Every statement is scoped to the restaurant, and reads are scoped to one person.</summary>
public sealed class NotificationRepository(IDbConnectionFactory db) : INotificationRepository
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public async Task<NotificationFeed> FeedAsync(Guid tenant, Guid outlet, Guid user, IReadOnlyCollection<string> granted, CancellationToken ct)
    {
        var kinds = NotificationCatalogue.For(granted).ToDictionary(kind => kind.Kind);
        try
        {
            await using var connection = await db.OpenConnectionAsync(ct);
            var settings = new NotificationSettings().Normalised();
            await using (var command = new NpgsqlCommand(
                "SELECT settings::text FROM hospitality_private.notification_preference WHERE tenant_id = @tenant AND user_id = @user", connection))
            {
                command.Parameters.AddWithValue("tenant", tenant);
                command.Parameters.AddWithValue("user", user);
                if (await command.ExecuteScalarAsync(ct) is string saved)
                    settings = (JsonSerializer.Deserialize<NotificationSettings>(saved, Json) ?? settings).Normalised();
            }
            var items = new List<NotificationItem>();
            await using (var command = new NpgsqlCommand("""
                SELECT n.id, n.kind, n.title, n.body, n.created_at, r.user_id IS NOT NULL,
                    n.resolved_at IS NOT NULL OR COALESCE(n.expires_at < now(), false)
                  FROM hospitality_private.notification n
                  LEFT JOIN hospitality_private.notification_read r ON r.notification_id = n.id AND r.user_id = @user
                 WHERE n.tenant_id = @tenant AND n.outlet_id = @outlet AND n.created_at > now() - interval '24 hours'
                   AND n.kind = ANY(@kinds) AND (n.target_user IS NULL OR n.target_user = @user) AND n.actor_id IS DISTINCT FROM @user
                 ORDER BY n.id DESC LIMIT 60
                """, connection))
            {
                command.Parameters.AddWithValue("tenant", tenant);
                command.Parameters.AddWithValue("outlet", outlet);
                command.Parameters.AddWithValue("user", user);
                command.Parameters.AddWithValue("kinds", kinds.Keys.ToArray());
                await using var reader = await command.ExecuteReaderAsync(ct);
                while (await reader.ReadAsync(ct))
                {
                    var kind = kinds[reader.GetString(1)];
                    items.Add(new(reader.GetInt64(0), kind.Kind, kind.Priority.ToString().ToLowerInvariant(), kind.Group, reader.GetString(2),
                        reader.IsDBNull(3) ? null : reader.GetString(3), kind.Link, reader.GetFieldValue<DateTimeOffset>(4),
                        reader.GetBoolean(5), reader.GetBoolean(6)));
                }
            }
            return new(true, items, settings);
        }
        catch (PostgresException e) when (e.SqlState == PostgresErrorCodes.UndefinedTable)
        {
            return new(false, [], new NotificationSettings().Normalised());
        }
    }

    public async Task MarkReadAsync(Guid tenant, Guid outlet, Guid user, IReadOnlyList<long> ids, CancellationToken ct)
    {
        try
        {
            await using var connection = await db.OpenConnectionAsync(ct);
            await using var command = new NpgsqlCommand("""
                INSERT INTO hospitality_private.notification_read (notification_id, user_id)
                SELECT id, @user FROM hospitality_private.notification
                 WHERE tenant_id = @tenant AND outlet_id = @outlet AND id = ANY(@ids)
                ON CONFLICT DO NOTHING
                """, connection);
            command.Parameters.AddWithValue("tenant", tenant);
            command.Parameters.AddWithValue("outlet", outlet);
            command.Parameters.AddWithValue("user", user);
            command.Parameters.AddWithValue("ids", ids.ToArray());
            await command.ExecuteNonQueryAsync(ct);
        }
        catch (PostgresException e) when (e.SqlState == PostgresErrorCodes.UndefinedTable) { }
    }

    public async Task<bool> SaveSettingsAsync(Guid tenant, Guid user, NotificationSettings settings, CancellationToken ct)
    {
        try
        {
            await using var connection = await db.OpenConnectionAsync(ct);
            await using var command = new NpgsqlCommand("""
                INSERT INTO hospitality_private.notification_preference (tenant_id, user_id, settings)
                VALUES (@tenant, @user, @settings::jsonb)
                ON CONFLICT (tenant_id, user_id) DO UPDATE SET settings = EXCLUDED.settings, updated_at = now()
                """, connection);
            command.Parameters.AddWithValue("tenant", tenant);
            command.Parameters.AddWithValue("user", user);
            command.Parameters.AddWithValue("settings", JsonSerializer.Serialize(settings.Normalised(), Json));
            await command.ExecuteNonQueryAsync(ct);
            return true;
        }
        catch (PostgresException e) when (e.SqlState == PostgresErrorCodes.UndefinedTable)
        {
            return false;
        }
    }

    public async Task<IReadOnlyList<NotificationChange>> RecentChangesAsync(CancellationToken ct)
    {
        await using var connection = await db.OpenConnectionAsync(ct);
        await using var command = new NpgsqlCommand("""
            SELECT tenant_id, outlet_id, max(id), max(resolved_at) FROM hospitality_private.notification
             WHERE created_at > now() - interval '2 minutes' OR resolved_at > now() - interval '2 minutes'
             GROUP BY tenant_id, outlet_id
            """, connection);
        var changes = new List<NotificationChange>();
        await using var reader = await command.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
            changes.Add(new(reader.GetGuid(0), reader.GetGuid(1), reader.GetInt64(2),
                reader.IsDBNull(3) ? null : reader.GetFieldValue<DateTimeOffset>(3)));
        return changes;
    }

    public async Task RaiseOverdueAsync(TimeSpan guestWait, TimeSpan kitchenWait, TimeSpan serveWait, CancellationToken ct)
    {
        await using var connection = await db.OpenConnectionAsync(ct);
        await using var command = new NpgsqlCommand("SELECT hospitality_private.raise_overdue_notifications(@guest, @kitchen, @serve)", connection);
        command.Parameters.AddWithValue("guest", guestWait);
        command.Parameters.AddWithValue("kitchen", kitchenWait);
        command.Parameters.AddWithValue("serve", serveWait);
        await command.ExecuteNonQueryAsync(ct);
    }
}
