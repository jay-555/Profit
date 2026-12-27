using System.Text.Json;
using HospitalityOS.Application.DTOs.Admin;
using Npgsql;
using NpgsqlTypes;

namespace HospitalityOS.Infrastructure.Persistence;

/// <summary>Restaurant admins and the features the Super Admin has switched on or off for each of them.</summary>
public sealed partial class PlatformAdminRepository
{
    private const string AccessChanged = "platform.access_changed";
    private static readonly JsonSerializerOptions AuditJson = new(JsonSerializerDefaults.Web);

    // Someone with a feature switched off stays listed after moving to another role, so it can be switched on again.
    private const string AdminMembership = """
        (tm.role IN ('owner', 'admin') OR EXISTS (
            SELECT 1 FROM hospitality_private.admin_access x WHERE x.tenant_id = tm.tenant_id AND x.user_id = tm.user_id))
        """;

    private const string LegacyAdminMembership = "tm.role IN ('owner', 'admin')";

    private static string AdminSql(string membership) => $"""
        SELECT
            tm.id,
            tm.user_id,
            COALESCE(
                NULLIF(p.full_name, ''),
                NULLIF(u.full_name, ''),
                split_part(COALESCE(NULLIF(p.email, ''), u.email, ''), '@', 1)
            ) AS display_name,
            COALESCE(NULLIF(p.email, ''), u.email, '') AS email,
            tm.role,
            tm.is_active,
            t.id,
            t.name,
            t.slug,
            tm.created_at,
            hospitality_private.effective_permissions(tm.id),
            tm.role = 'owner' AND tm.is_active AND NOT EXISTS (
                SELECT 1 FROM public.tenant_members other
                WHERE other.tenant_id = tm.tenant_id AND other.role = 'owner' AND other.is_active AND other.id <> tm.id)
        FROM public.tenant_members tm
        INNER JOIN public.tenants t ON t.id = tm.tenant_id
        LEFT JOIN public.profiles p ON p.id = tm.user_id
        LEFT JOIN hospitality_private.login_user u ON u.id = tm.user_id
        WHERE {membership} AND (@membership IS NULL OR tm.id = @membership)
        ORDER BY tm.created_at DESC;
        """;

    public async Task<IReadOnlyList<RegisteredAdminDto>> GetRegisteredAdminsAsync(
        CancellationToken cancellationToken = default)
    {
        await using var connection = new NpgsqlConnection(_connectionString);
        await connection.OpenAsync(cancellationToken);
        return (await ReadAdminsAsync(connection, null, cancellationToken)).Select(row => row.Admin).ToList();
    }

    public async Task<AdminAccessDto?> GetAdminAccessAsync(
        Guid membershipId,
        CancellationToken cancellationToken = default)
    {
        await using var connection = new NpgsqlConnection(_connectionString);
        await connection.OpenAsync(cancellationToken);
        var found = await ReadAdminsAsync(connection, membershipId, cancellationToken);
        if (found.Count == 0)
        {
            return null;
        }

        var (admin, onlyOwner) = found[0];
        await using var command = new NpgsqlCommand("""
            SELECT a.created_at, COALESCE(NULLIF(p.full_name, ''), NULLIF(p.email, ''), u.email), a.details::text
            FROM public.tenant_role_audit a
            LEFT JOIN public.profiles p ON p.id = a.actor_id
            LEFT JOIN hospitality_private.login_user u ON u.id = a.actor_id
            WHERE a.tenant_id = @tenant AND a.action = @action AND a.target = @target
            ORDER BY a.id DESC
            LIMIT 50;
            """, connection);
        command.Parameters.AddWithValue("tenant", admin.TenantId);
        command.Parameters.AddWithValue("action", AccessChanged);
        command.Parameters.AddWithValue("target", AuditTarget(admin.UserId));

        var history = new List<AdminAccessChangeDto>();
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
        {
            var details = JsonSerializer.Deserialize<AccessAudit>(reader.GetString(2), AuditJson)!;
            history.Add(new AdminAccessChangeDto(
                reader.GetFieldValue<DateTimeOffset>(0),
                reader.IsDBNull(1) ? null : reader.GetString(1),
                details.On,
                details.Off,
                details.Reason));
        }

        return new AdminAccessDto(admin, onlyOwner, history);
    }

    public async Task<bool> SetAdminAccessAsync(
        Guid membershipId,
        Guid actorId,
        IReadOnlyDictionary<string, bool> changes,
        string? reason,
        CancellationToken cancellationToken = default)
    {
        await using var connection = new NpgsqlConnection(_connectionString);
        await connection.OpenAsync(cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);

        NpgsqlCommand Command(string sql, params (string Name, object Value)[] values)
        {
            var command = new NpgsqlCommand(sql, connection, transaction);
            foreach (var (name, value) in values)
            {
                command.Parameters.AddWithValue(name, value);
            }

            return command;
        }

        // The same lock every role change and permission check takes, so requests already waiting see the new access.
        await using (var tenantLock = Command("""
            SELECT t.id FROM public.tenants t
            WHERE t.id = (SELECT tenant_id FROM public.tenant_members WHERE id = @member) FOR UPDATE
            """, ("member", membershipId)))
        {
            if (await tenantLock.ExecuteScalarAsync(cancellationToken) is null)
            {
                return false;
            }
        }

        Guid tenantId, userId;
        string[] restaurant, before;
        await using (var member = Command($"""
            SELECT tm.tenant_id, tm.user_id, hospitality_private.restaurant_permissions(tm.id),
                   hospitality_private.effective_permissions(tm.id)
            FROM public.tenant_members tm WHERE tm.id = @member AND {AdminMembership}
            """, ("member", membershipId)))
        await using (var reader = await member.ExecuteReaderAsync(cancellationToken))
        {
            if (!await reader.ReadAsync(cancellationToken))
            {
                return false;
            }

            tenantId = reader.GetGuid(0);
            userId = reader.GetGuid(1);
            restaurant = reader.GetFieldValue<string[]>(2);
            before = reader.GetFieldValue<string[]>(3);
        }

        foreach (var (permission, allowed) in changes)
        {
            // "Off" is always stored, so nothing in the restaurant can grant it later. "On" is stored only when the
            // restaurant's own roles don't already give it.
            await using var change = allowed && restaurant.Contains(permission)
                ? Command("""
                    DELETE FROM hospitality_private.admin_access
                    WHERE tenant_id = @tenant AND user_id = @user AND permission_key = @permission
                    """, ("tenant", tenantId), ("user", userId), ("permission", permission))
                : Command("""
                    INSERT INTO hospitality_private.admin_access (tenant_id, user_id, permission_key, allowed, changed_by)
                    VALUES (@tenant, @user, @permission, @allowed, @actor)
                    ON CONFLICT (tenant_id, user_id, permission_key) DO UPDATE
                    SET allowed = excluded.allowed, changed_by = excluded.changed_by, changed_at = now()
                    """, ("tenant", tenantId), ("user", userId), ("permission", permission), ("allowed", allowed), ("actor", actorId));
            await change.ExecuteNonQueryAsync(cancellationToken);
        }

        string[] after;
        await using (var result = Command("SELECT hospitality_private.effective_permissions(@member)", ("member", membershipId)))
        {
            after = (string[])(await result.ExecuteScalarAsync(cancellationToken))!;
        }

        var turnedOn = after.Except(before).Order().ToArray();
        var turnedOff = before.Except(after).Order().ToArray();
        if (turnedOn.Length + turnedOff.Length > 0)
        {
            await using var audit = Command("""
                INSERT INTO public.tenant_role_audit (tenant_id, actor_id, action, target, details)
                VALUES (@tenant, @actor, @action, @target, @details)
                """, ("tenant", tenantId), ("actor", actorId), ("action", AccessChanged), ("target", AuditTarget(userId)));
            audit.Parameters.AddWithValue("details", NpgsqlDbType.Jsonb,
                JsonSerializer.Serialize(new AccessAudit(turnedOn, turnedOff, reason), AuditJson));
            await audit.ExecuteNonQueryAsync(cancellationToken);
        }

        await transaction.CommitAsync(cancellationToken);
        return true;
    }

    private sealed record AccessAudit(string[] On, string[] Off, string? Reason);

    /// <summary>By person, like the decisions themselves, so the history survives being removed and added again.</summary>
    private static string AuditTarget(Guid userId) => "user:" + userId;

    private static async Task<List<(RegisteredAdminDto Admin, bool OnlyActiveOwner)>> ReadAdminsAsync(
        NpgsqlConnection connection,
        Guid? membershipId,
        CancellationToken cancellationToken)
    {
        try
        {
            return await ReadAdminsAsync(connection, AdminSql(AdminMembership), membershipId, cancellationToken);
        }
        // The update's script has not been run yet, so there are no decisions to look up.
        catch (PostgresException error) when (error.SqlState == PostgresErrorCodes.UndefinedTable)
        {
            return await ReadAdminsAsync(connection, AdminSql(LegacyAdminMembership), membershipId, cancellationToken);
        }
    }

    private static async Task<List<(RegisteredAdminDto Admin, bool OnlyActiveOwner)>> ReadAdminsAsync(
        NpgsqlConnection connection,
        string sql,
        Guid? membershipId,
        CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(sql, connection);
        command.Parameters.AddWithValue("membership", NpgsqlDbType.Uuid, (object?)membershipId ?? DBNull.Value);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);

        var list = new List<(RegisteredAdminDto, bool)>();
        while (await reader.ReadAsync(cancellationToken))
        {
            list.Add((new RegisteredAdminDto(
                MembershipId: reader.GetGuid(0),
                UserId: reader.GetGuid(1),
                Name: reader.GetString(2),
                Email: reader.GetString(3),
                Role: reader.GetString(4),
                IsActive: reader.GetBoolean(5),
                TenantId: reader.GetGuid(6),
                TenantName: reader.GetString(7),
                TenantSlug: reader.GetString(8),
                CreatedAt: reader.GetFieldValue<DateTimeOffset>(9),
                Permissions: reader.GetFieldValue<string[]>(10)), reader.GetBoolean(11)));
        }

        return list;
    }
}
