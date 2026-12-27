using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using Microsoft.Extensions.Configuration;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed class StaffOutletAssignments(IConfiguration configuration)
    : IStaffOutletAssignments, IStaffOutletRoleService
{
    private NpgsqlConnection Connect() => new(configuration.GetConnectionString("DefaultConnection")
        ?? throw new InvalidOperationException("DefaultConnection required."));

    public async Task<Guid[]> AccessibleIdsAsync(Guid tenantId, Guid userId, CancellationToken ct)
    {
        await using var db = Connect();
        await db.OpenAsync(ct);
        await using var cmd = new NpgsqlCommand("""
            SELECT a.outlet_id FROM public.staff_outlet_assignments a
            JOIN public.tenant_members m ON m.id=a.member_id AND m.tenant_id=a.tenant_id
            JOIN public.outlets o ON o.id=a.outlet_id AND o.tenant_id=a.tenant_id
            JOIN public.tenants t ON t.id=a.tenant_id
            WHERE a.tenant_id=@tenant AND m.user_id=@user AND m.is_active AND o.is_active AND t.is_active
            """, db);
        cmd.Parameters.AddWithValue("tenant", tenantId);
        cmd.Parameters.AddWithValue("user", userId);
        var ids = new List<Guid>();
        try
        {
            await using var reader = await cmd.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct)) ids.Add(reader.GetGuid(0));
        }
        catch (PostgresException ex) when (ex.SqlState == "42P01")
        {
            return Array.Empty<Guid>();
        }
        return ids.ToArray();
    }

    public async Task<Guid[]?> GetAsync(Guid tenantId, Guid memberId, CancellationToken ct) =>
        (await GetMemberOutletAssignmentsAsync(tenantId, memberId, ct))?.Select(x => x.OutletId).ToArray();

    public Task<bool> ReplaceAsync(Guid tenantId, Guid actorId, Guid memberId, Guid[] outletIds, CancellationToken ct) =>
        ReplaceMemberOutletAssignmentsAsync(
            tenantId,
            actorId,
            memberId,
            outletIds.Select(id => new OutletRoleAssignmentDto(id, null)).ToArray(),
            ct);

    public async Task<OutletScopedAccess?> GetOutletScopedAccessAsync(
        Guid tenantId,
        Guid userId,
        Guid outletId,
        CancellationToken ct = default)
    {
        await using var db = Connect();
        await db.OpenAsync(ct);
        await using var cmd = new NpgsqlCommand("""
            SELECT COALESCE(ar.role_key, mr.role_key, m.role),
                   hospitality_private.effective_permissions(m.id, o.id)
            FROM public.tenants t
            JOIN public.tenant_members m ON m.tenant_id = t.id AND m.user_id = @user AND m.is_active
            JOIN public.outlets o ON o.tenant_id = t.id AND o.id = @outlet AND o.is_active
            LEFT JOIN public.tenant_roles mr ON mr.tenant_id = m.tenant_id AND mr.id = m.role_id
            JOIN public.staff_outlet_assignments a
              ON a.tenant_id = t.id AND a.member_id = m.id AND a.outlet_id = o.id
            LEFT JOIN public.tenant_roles ar ON ar.tenant_id = a.tenant_id AND ar.id = a.role_id
            WHERE t.id = @tenant AND t.is_active AND m.role <> 'owner'
            """, db);
        cmd.Parameters.AddWithValue("tenant", tenantId);
        cmd.Parameters.AddWithValue("user", userId);
        cmd.Parameters.AddWithValue("outlet", outletId);

        try
        {
            await using var reader = await cmd.ExecuteReaderAsync(ct);
            if (!await reader.ReadAsync(ct)) return null;
            var roleKey = reader.GetString(0);
            var permissions = reader.IsDBNull(1)
                ? Array.Empty<string>()
                : reader.GetFieldValue<string[]>(1);
            return new OutletScopedAccess(roleKey, permissions);
        }
        catch (PostgresException ex) when (ex.SqlState is "42883" or "42703" or "42P01")
        {
            // Deny scoped access when the assignment schema is unavailable.
            return null;
        }
    }

    public async Task<IReadOnlyList<OutletRoleAssignmentDto>?> GetMemberOutletAssignmentsAsync(
        Guid tenantId,
        Guid memberId,
        CancellationToken ct = default)
    {
        await using var db = Connect();
        await db.OpenAsync(ct);

        const string sqlWithRoles = """
            SELECT a.outlet_id, r.role_key, r.label
            FROM public.tenant_members m
            LEFT JOIN public.staff_outlet_assignments a ON a.member_id = m.id AND a.tenant_id = m.tenant_id
            LEFT JOIN public.tenant_roles r ON r.tenant_id = a.tenant_id AND r.id = a.role_id
            WHERE m.id = @member AND m.tenant_id = @tenant AND m.role <> 'owner'
            ORDER BY a.outlet_id
            """;

        try
        {
            return await ReadAssignmentsAsync(db, sqlWithRoles, tenantId, memberId, includeRoles: true, ct);
        }
        catch (PostgresException ex) when (ex.SqlState == "42703")
        {
            const string legacySql = """
                SELECT a.outlet_id
                FROM public.tenant_members m
                LEFT JOIN public.staff_outlet_assignments a ON a.member_id = m.id AND a.tenant_id = m.tenant_id
                WHERE m.id = @member AND m.tenant_id = @tenant AND m.role <> 'owner'
                ORDER BY a.outlet_id
                """;
            return await ReadAssignmentsAsync(db, legacySql, tenantId, memberId, includeRoles: false, ct);
        }
    }

    private static async Task<IReadOnlyList<OutletRoleAssignmentDto>?> ReadAssignmentsAsync(
        NpgsqlConnection db,
        string sql,
        Guid tenantId,
        Guid memberId,
        bool includeRoles,
        CancellationToken ct)
    {
        await using var cmd = new NpgsqlCommand(sql, db);
        cmd.Parameters.AddWithValue("tenant", tenantId);
        cmd.Parameters.AddWithValue("member", memberId);
        await using var reader = await cmd.ExecuteReaderAsync(ct);
        var items = new List<OutletRoleAssignmentDto>();
        var found = false;
        while (await reader.ReadAsync(ct))
        {
            found = true;
            if (!reader.IsDBNull(0))
            {
                items.Add(new OutletRoleAssignmentDto(
                    reader.GetGuid(0),
                    includeRoles && !reader.IsDBNull(1) ? reader.GetString(1) : null,
                    includeRoles && !reader.IsDBNull(2) ? reader.GetString(2) : null));
            }
        }
        return found ? items : null;
    }

    public async Task<bool> ReplaceMemberOutletAssignmentsAsync(
        Guid tenantId,
        Guid actorId,
        Guid memberId,
        IReadOnlyList<OutletRoleAssignmentDto> assignments,
        CancellationToken ct = default)
    {
        var outletIds = assignments.Select(x => x.OutletId).ToArray();
        var requestedRoleKeys = assignments
            .Select(x => string.IsNullOrWhiteSpace(x.RoleKey) ? null : x.RoleKey.Trim().ToLowerInvariant())
            .ToArray();

        if (requestedRoleKeys.Any(k => k == AppRoles.Owner))
            return false;

        await using var db = Connect();
        await db.OpenAsync(ct);
        await using var tx = await db.BeginTransactionAsync(ct);

        NpgsqlCommand Command(string sql)
        {
            var cmd = new NpgsqlCommand(sql, db, tx);
            cmd.Parameters.AddWithValue("tenant", tenantId);
            cmd.Parameters.AddWithValue("member", memberId);
            cmd.Parameters.AddWithValue("ids", outletIds);
            cmd.Parameters.AddWithValue("actor", actorId);
            return cmd;
        }

        await using (var tenant = Command("SELECT id FROM public.tenants WHERE id=@tenant AND is_active FOR UPDATE"))
            if (await tenant.ExecuteScalarAsync(ct) is null) throw new MembershipMutationConflictException();

        await using (var actor = Command("SELECT id FROM public.tenant_members WHERE tenant_id=@tenant AND user_id=@actor AND is_active AND role='owner' FOR UPDATE"))
            if (await actor.ExecuteScalarAsync(ct) is null) throw new MembershipMutationConflictException();

        await using (var member = Command("SELECT id FROM public.tenant_members WHERE id=@member AND tenant_id=@tenant AND is_active AND role <> 'owner' FOR UPDATE"))
            if (await member.ExecuteScalarAsync(ct) is null) return false;

        await using (var outlets = Command("SELECT id FROM public.outlets WHERE tenant_id=@tenant AND is_active AND id=ANY(@ids) ORDER BY id FOR SHARE"))
        await using (var reader = await outlets.ExecuteReaderAsync(ct))
        {
            var count = 0;
            while (await reader.ReadAsync(ct)) count++;
            if (count != outletIds.Length) return false;
        }

        var distinctRoles = requestedRoleKeys.Where(k => k is not null).Distinct().Cast<string>().ToArray();
        var roleIdsByKey = new Dictionary<string, Guid>(StringComparer.OrdinalIgnoreCase);
        if (distinctRoles.Length > 0)
        {
            await using var rolesCmd = new NpgsqlCommand("""
                SELECT role_key, id
                FROM public.tenant_roles
                WHERE tenant_id = @tenant AND role_key = ANY(@roleKeys) AND role_key <> 'owner'
                """, db, tx);
            rolesCmd.Parameters.AddWithValue("tenant", tenantId);
            rolesCmd.Parameters.AddWithValue("roleKeys", distinctRoles);
            await using var rolesReader = await rolesCmd.ExecuteReaderAsync(ct);
            while (await rolesReader.ReadAsync(ct))
            {
                roleIdsByKey[rolesReader.GetString(0)] = rolesReader.GetGuid(1);
            }
            if (roleIdsByKey.Count != distinctRoles.Length)
                return false;
        }

        if (distinctRoles.Length > 0)
        {
            // An owner with fewer features can't hand out more than they have. Roles already given stay as they are.
            await using var delegable = new NpgsqlCommand("""
                SELECT hospitality_private.effective_permissions(m.id), ARRAY(
                    SELECT DISTINCT unnest(r.permission_keys)
                    FROM unnest(@ids, @roleKeys) AS wanted(outlet_id, role_key)
                    JOIN public.tenant_roles r ON r.tenant_id = @tenant AND r.role_key = wanted.role_key
                    WHERE NOT EXISTS (
                        SELECT 1 FROM public.staff_outlet_assignments a
                        WHERE a.tenant_id = @tenant AND a.member_id = @member
                          AND a.outlet_id = wanted.outlet_id AND a.role_id = r.id))
                FROM public.tenant_members m
                WHERE m.tenant_id = @tenant AND m.user_id = @actor
                """, db, tx);
            delegable.Parameters.AddWithValue("tenant", tenantId);
            delegable.Parameters.AddWithValue("member", memberId);
            delegable.Parameters.AddWithValue("actor", actorId);
            delegable.Parameters.AddWithValue("ids", outletIds);
            delegable.Parameters.AddWithValue("roleKeys", requestedRoleKeys);
            await using var delegableReader = await delegable.ExecuteReaderAsync(ct);
            if (!await delegableReader.ReadAsync(ct)) throw new MembershipMutationConflictException();
            TenantMembershipRepository.EnsureDelegable(
                delegableReader.GetFieldValue<string[]>(0), delegableReader.GetFieldValue<string[]>(1));
        }

        await using (var remove = Command("DELETE FROM public.staff_outlet_assignments WHERE tenant_id=@tenant AND member_id=@member"))
            await remove.ExecuteNonQueryAsync(ct);

        for (var i = 0; i < outletIds.Length; i++)
        {
            var roleKey = requestedRoleKeys[i];
            Guid? roleId = roleKey is not null ? roleIdsByKey[roleKey] : null;
            await using var add = new NpgsqlCommand("""
                INSERT INTO public.staff_outlet_assignments(tenant_id, member_id, outlet_id, role_id)
                VALUES(@tenant, @member, @outlet, @roleId)
                """, db, tx);
            add.Parameters.AddWithValue("tenant", tenantId);
            add.Parameters.AddWithValue("member", memberId);
            add.Parameters.AddWithValue("outlet", outletIds[i]);
            add.Parameters.AddWithValue("roleId", (object?)roleId ?? DBNull.Value);
            try
            {
                await add.ExecuteNonQueryAsync(ct);
            }
            catch (PostgresException ex) when (ex.SqlState == "42703" && roleId is null)
            {
                await using var legacyAdd = new NpgsqlCommand("""
                    INSERT INTO public.staff_outlet_assignments(tenant_id, member_id, outlet_id)
                    VALUES(@tenant, @member, @outlet)
                    """, db, tx);
                legacyAdd.Parameters.AddWithValue("tenant", tenantId);
                legacyAdd.Parameters.AddWithValue("member", memberId);
                legacyAdd.Parameters.AddWithValue("outlet", outletIds[i]);
                await legacyAdd.ExecuteNonQueryAsync(ct);
            }
        }

        await using (var audit = new NpgsqlCommand("""
            INSERT INTO public.tenant_role_audit(tenant_id, actor_id, action, target, details)
            VALUES(@tenant, @actor, 'employee.outlets_updated', @member::text,
                jsonb_build_object('outletCount', @outletCount, 'roleOverridesCount', @overrideCount))
            """, db, tx))
        {
            audit.Parameters.AddWithValue("tenant", tenantId);
            audit.Parameters.AddWithValue("actor", actorId);
            audit.Parameters.AddWithValue("member", memberId);
            audit.Parameters.AddWithValue("outletCount", outletIds.Length);
            audit.Parameters.AddWithValue("overrideCount", requestedRoleKeys.Count(k => k is not null));
            await audit.ExecuteNonQueryAsync(ct);
        }

        await tx.CommitAsync(ct);
        return true;
    }
}
