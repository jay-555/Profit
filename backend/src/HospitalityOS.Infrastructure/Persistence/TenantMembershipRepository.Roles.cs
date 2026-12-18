using System.Text.Json;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using Npgsql;
using NpgsqlTypes;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed partial class TenantMembershipRepository : ITenantRoleRepository
{
    private const string RoleColumns = "id, role_key, label, is_system, permission_keys, revision";

    public async Task<bool> RoleExistsAsync(Guid tenantId, string role, CancellationToken cancellationToken = default)
    {
        await using var connection = new NpgsqlConnection(_connectionString);
        await connection.OpenAsync(cancellationToken);
        await using var command = new NpgsqlCommand("""
            SELECT EXISTS (SELECT 1 FROM public.tenant_roles WHERE tenant_id = @tenant AND role_key = @role)
            """, connection);
        command.Parameters.AddWithValue("tenant", tenantId);
        command.Parameters.AddWithValue("role", role);
        return await command.ExecuteScalarAsync(cancellationToken) is true;
    }

    public async Task<IReadOnlyList<TenantRole>> ListAsync(Guid tenantId, CancellationToken ct)
    {
        await using var connection = new NpgsqlConnection(_connectionString);
        await connection.OpenAsync(ct);
        await using var command = new NpgsqlCommand(
            $"SELECT {RoleColumns} FROM public.tenant_roles WHERE tenant_id = @tenant ORDER BY is_system DESC, label, role_key", connection);
        command.Parameters.AddWithValue("tenant", tenantId);
        await using var reader = await command.ExecuteReaderAsync(ct);
        var roles = new List<TenantRole>();
        while (await reader.ReadAsync(ct))
            roles.Add(ReadRole(reader));
        return roles;
    }

    public async Task SaveAsync(Guid tenantId, Guid actorId, Guid? id, string key, string label, string[] permissions, long? revision, CancellationToken ct)
    {
        await using var connection = new NpgsqlConnection(_connectionString);
        await connection.OpenAsync(ct);
        await using var transaction = await connection.BeginTransactionAsync(ct);
        var actor = await LockRoleMutationAsync(connection, transaction, tenantId, actorId, ct);
        EnsureDelegable(actor.Permissions, permissions);

        var existing = id is Guid roleId ? await GetRoleAsync(connection, transaction, tenantId, roleId, ct) : null;
        if (existing is not null)
        {
            EnsureEditable(existing, actor.Permissions);
            if (existing.Revision != revision)
                throw new RoleMutationException(409, "This role has changed. Reload it and try again.");
        }

        await using var command = new NpgsqlCommand(existing is null
            ? """
                INSERT INTO public.tenant_roles (id, tenant_id, role_key, label, permission_keys)
                VALUES (@id, @tenant, @key, @label, @permissions)
                ON CONFLICT (tenant_id, role_key) DO NOTHING
                """
            : """
                UPDATE public.tenant_roles SET label = @label, permission_keys = @permissions, revision = revision + 1
                WHERE tenant_id = @tenant AND id = @id
                """, connection, transaction);
        var targetId = existing?.Id ?? Guid.NewGuid();
        command.Parameters.AddWithValue("id", targetId);
        command.Parameters.AddWithValue("tenant", tenantId);
        command.Parameters.AddWithValue("key", key);
        command.Parameters.AddWithValue("label", label);
        command.Parameters.AddWithValue("permissions", permissions);
        if (await command.ExecuteNonQueryAsync(ct) != 1)
            throw new RoleMutationException(409, "A role with this key already exists.");

        await AuditAsync(connection, transaction, tenantId, actorId, existing is null ? "role.created" : "role.updated",
            targetId, new { key = existing?.Key ?? key, label, previous = existing?.PermissionKeys, permissions }, ct);
        await transaction.CommitAsync(ct);
    }

    public async Task DeleteAsync(Guid tenantId, Guid actorId, Guid id, CancellationToken ct)
    {
        await using var connection = new NpgsqlConnection(_connectionString);
        await connection.OpenAsync(ct);
        await using var transaction = await connection.BeginTransactionAsync(ct);
        var actor = await LockRoleMutationAsync(connection, transaction, tenantId, actorId, ct);
        var role = await GetRoleAsync(connection, transaction, tenantId, id, ct);
        EnsureEditable(role, actor.Permissions);

        await using var command = new NpgsqlCommand("""
            DELETE FROM public.tenant_roles r WHERE r.tenant_id = @tenant AND r.id = @id
                AND NOT EXISTS (SELECT 1 FROM public.tenant_members m WHERE m.tenant_id = r.tenant_id AND m.role_id = r.id)
                AND NOT EXISTS (SELECT 1 FROM public.staff_outlet_assignments a WHERE a.tenant_id = r.tenant_id AND a.role_id = r.id)
            """, connection, transaction);
        command.Parameters.AddWithValue("id", id);
        command.Parameters.AddWithValue("tenant", tenantId);
        if (await command.ExecuteNonQueryAsync(ct) != 1)
            throw new RoleMutationException(409, "Reassign all members using this role before deleting it.");
        await AuditAsync(connection, transaction, tenantId, actorId, "role.deleted", id, role, ct);
        await transaction.CommitAsync(ct);
    }

    public async Task<MemberAccess> GetMemberAccessAsync(Guid tenantId, Guid memberId, CancellationToken ct)
    {
        await using var connection = new NpgsqlConnection(_connectionString);
        await connection.OpenAsync(ct);
        await using var command = new NpgsqlCommand("""
            SELECT r.permission_keys, hospitality_private.effective_permissions(m.id),
                   o.permission_key, o.allowed, o.expires_at, o.reason
            FROM public.tenant_members m
            JOIN public.tenant_roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id
            LEFT JOIN public.tenant_permission_overrides o ON o.member_id = m.id
            WHERE m.tenant_id = @tenant AND m.id = @member
            ORDER BY o.permission_key
            """, connection);
        command.Parameters.AddWithValue("tenant", tenantId);
        command.Parameters.AddWithValue("member", memberId);
        await using var reader = await command.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct))
            throw new RoleMutationException(404, "Member not found.");

        var grants = reader.GetFieldValue<string[]>(0);
        var effective = reader.GetFieldValue<string[]>(1);
        var overrides = new List<MemberPermissionOverride>();
        do
        {
            if (!reader.IsDBNull(2))
                overrides.Add(new(reader.GetString(2), reader.GetBoolean(3),
                    reader.IsDBNull(4) ? null : reader.GetFieldValue<DateTimeOffset>(4),
                    reader.IsDBNull(5) ? null : reader.GetString(5)));
        } while (await reader.ReadAsync(ct));
        return new(grants, effective, overrides);
    }

    public async Task SetOverrideAsync(Guid tenantId, Guid actorId, Guid memberId, string permission, bool? allowed, DateTimeOffset? expiresAt, string? reason, CancellationToken ct)
    {
        await using var connection = new NpgsqlConnection(_connectionString);
        await connection.OpenAsync(ct);
        await using var transaction = await connection.BeginTransactionAsync(ct);
        var actor = await LockRoleMutationAsync(connection, transaction, tenantId, actorId, ct);
        if (!actor.Permissions.Contains(Permissions.MembersManage))
            throw new RoleMutationException(403, "Managing members is required.");
        if (allowed is not false)
            EnsureDelegable(actor.Permissions, [permission]);

        await using var target = new NpgsqlCommand("""
            SELECT role FROM public.tenant_members WHERE tenant_id = @tenant AND id = @member
            """, connection, transaction);
        target.Parameters.AddWithValue("tenant", tenantId);
        target.Parameters.AddWithValue("member", memberId);
        var role = await target.ExecuteScalarAsync(ct) as string
            ?? throw new RoleMutationException(404, "Member not found.");
        if (actor.MemberId == memberId || role == AppRoles.Owner)
            throw new RoleMutationException(403, "Permission overrides are unavailable for owners and your own membership.");
        if (actor.Role != AppRoles.Owner)
            await VerifyTargetGrantsAsync(connection, transaction, tenantId, memberId, actor.Permissions, ct);
        if (expiresAt <= DateTimeOffset.UtcNow)
            throw new RoleMutationException(400, "Choose an expiry in the future.");

        await using var command = new NpgsqlCommand(allowed is null
            ? "DELETE FROM public.tenant_permission_overrides WHERE member_id = @member AND permission_key = @permission"
            : """
                INSERT INTO public.tenant_permission_overrides (member_id, permission_key, allowed, expires_at, reason)
                VALUES (@member, @permission, @allowed, @expires, @reason)
                ON CONFLICT (member_id, permission_key) DO UPDATE
                SET allowed = excluded.allowed, expires_at = excluded.expires_at, reason = excluded.reason
                """, connection, transaction);
        command.Parameters.AddWithValue("member", memberId);
        command.Parameters.AddWithValue("permission", permission);
        command.Parameters.AddWithValue("allowed", NpgsqlDbType.Boolean, (object?)allowed ?? DBNull.Value);
        command.Parameters.AddWithValue("expires", NpgsqlDbType.TimestampTz, (object?)expiresAt?.ToUniversalTime() ?? DBNull.Value);
        command.Parameters.AddWithValue("reason", NpgsqlDbType.Text, (object?)reason ?? DBNull.Value);
        await command.ExecuteNonQueryAsync(ct);
        await AuditAsync(connection, transaction, tenantId, actorId, "member.permission_updated",
            memberId, new { permission, allowed, expiresAt, reason }, ct);
        await transaction.CommitAsync(ct);
    }

    private static async Task<TenantRole> GetRoleAsync(NpgsqlConnection connection, NpgsqlTransaction transaction, Guid tenantId, Guid id, CancellationToken ct)
    {
        await using var command = new NpgsqlCommand(
            $"SELECT {RoleColumns} FROM public.tenant_roles WHERE tenant_id = @tenant AND id = @id", connection, transaction);
        command.Parameters.AddWithValue("tenant", tenantId);
        command.Parameters.AddWithValue("id", id);
        await using var reader = await command.ExecuteReaderAsync(ct);
        return await reader.ReadAsync(ct) ? ReadRole(reader) : throw new RoleMutationException(404, "Role not found.");
    }

    private static TenantRole ReadRole(NpgsqlDataReader reader) => new(
        reader.GetGuid(0), reader.GetString(1), reader.GetString(2), reader.GetBoolean(3),
        reader.GetFieldValue<string[]>(4), reader.GetInt64(5));

    private static void EnsureEditable(TenantRole role, string[] actorGrants)
    {
        if (role.IsSystem)
            throw new RoleMutationException(403, "Seeded roles are protected.");
        EnsureDelegable(actorGrants, role.PermissionKeys);
    }

    private static void EnsureDelegable(string[] actorGrants, IEnumerable<string> grants)
    {
        if (grants.Except(actorGrants).Any())
            throw new RoleMutationException(403, "You can only delegate permissions you hold.");
    }

    private static async Task<(Guid MemberId, string Role, string[] Permissions)> LockRoleMutationAsync(
        NpgsqlConnection connection, NpgsqlTransaction transaction, Guid tenantId, Guid actorId, CancellationToken ct)
    {
        try { await LockTenantAsync(connection, transaction, tenantId, ct); }
        catch (MembershipMutationConflictException) { throw new RoleMutationException(403, "Tenant access changed."); }
        var actor = await ReadActorAsync(connection, transaction, tenantId, actorId, ct);
        if (actor is not { } current || !current.Permissions.Contains(Permissions.RolesManage))
            throw new RoleMutationException(403, "Managing roles is required.");
        return current;
    }

    private static async Task<(Guid MemberId, string Role, string[] Permissions)?> ReadActorAsync(
        NpgsqlConnection connection, NpgsqlTransaction transaction, Guid tenantId, Guid actorId, CancellationToken ct)
    {
        await using var command = new NpgsqlCommand("""
            SELECT id, role, hospitality_private.effective_permissions(id)
            FROM public.tenant_members WHERE tenant_id = @tenant AND user_id = @actor AND is_active FOR UPDATE
            """, connection, transaction);
        command.Parameters.AddWithValue("tenant", tenantId);
        command.Parameters.AddWithValue("actor", actorId);
        await using var reader = await command.ExecuteReaderAsync(ct);
        return await reader.ReadAsync(ct)
            ? (reader.GetGuid(0), reader.GetString(1), reader.GetFieldValue<string[]>(2))
            : null;
    }

    private static async Task AuditAsync(NpgsqlConnection connection, NpgsqlTransaction transaction, Guid tenantId,
        Guid actorId, string action, Guid target, object details, CancellationToken ct)
    {
        await using var command = new NpgsqlCommand("""
            INSERT INTO public.tenant_role_audit (tenant_id, actor_id, action, target, details)
            VALUES (@tenant, @actor, @action, @target, @details)
            """, connection, transaction);
        command.Parameters.AddWithValue("tenant", tenantId);
        command.Parameters.AddWithValue("actor", actorId);
        command.Parameters.AddWithValue("action", action);
        command.Parameters.AddWithValue("target", target.ToString());
        command.Parameters.AddWithValue("details", NpgsqlDbType.Jsonb, JsonSerializer.Serialize(details));
        await command.ExecuteNonQueryAsync(ct);
    }
}
