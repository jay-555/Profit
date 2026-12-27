using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.DTOs.Tenants;
using HospitalityOS.Domain.Entities;
using Microsoft.Extensions.Configuration;
using Npgsql;
using HospitalityOS.Domain.Constants;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed partial class TenantMembershipRepository : ITenantMembershipRepository
{
    private readonly string _connectionString;

    public TenantMembershipRepository(IConfiguration configuration)
    {
        _connectionString = configuration.GetConnectionString("DefaultConnection")
            ?? throw new InvalidOperationException(
                "ConnectionStrings:DefaultConnection must be configured.");
    }

    public async Task<IReadOnlyList<UserTenantDto>> GetUserTenantsAsync(
        Guid userId,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            SELECT t.id, t.name, t.slug, tm.role, hospitality_private.effective_permissions(tm.id)
            FROM public.tenant_members tm
            INNER JOIN public.tenants t ON t.id = tm.tenant_id
            WHERE tm.user_id = @userId
              AND tm.is_active = true
              AND t.is_active = true
            ORDER BY t.name;
            """;

        var results = new List<UserTenantDto>();

        await using var connection = new NpgsqlConnection(_connectionString);
        await connection.OpenAsync(cancellationToken);

        await using var command = new NpgsqlCommand(sql, connection);
        command.Parameters.AddWithValue("userId", userId);

        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
        {
            results.Add(new UserTenantDto(
                TenantId: reader.GetGuid(0),
                Name: reader.GetString(1),
                Slug: reader.GetString(2),
                Role: reader.GetString(3),
                Permissions: reader.GetFieldValue<string[]>(4)));
        }

        return results;
    }

    public async Task<UserTenantDto?> GetMembershipAsync(
        Guid userId,
        Guid tenantId,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            SELECT t.id, t.name, t.slug, tm.role, hospitality_private.effective_permissions(tm.id)
            FROM public.tenant_members tm
            INNER JOIN public.tenants t ON t.id = tm.tenant_id
            WHERE tm.user_id = @userId
              AND tm.tenant_id = @tenantId
              AND tm.is_active = true
              AND t.is_active = true
            LIMIT 1;
            """;

        await using var connection = new NpgsqlConnection(_connectionString);
        await connection.OpenAsync(cancellationToken);

        await using var command = new NpgsqlCommand(sql, connection);
        command.Parameters.AddWithValue("userId", userId);
        command.Parameters.AddWithValue("tenantId", tenantId);

        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        if (!await reader.ReadAsync(cancellationToken))
        {
            return null;
        }

        return new UserTenantDto(
            TenantId: reader.GetGuid(0),
            Name: reader.GetString(1),
            Slug: reader.GetString(2),
            Role: reader.GetString(3),
            Permissions: reader.GetFieldValue<string[]>(4));
    }

    public async Task<IReadOnlyList<TenantMemberDto>> GetTenantMembersAsync(
        Guid tenantId,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            SELECT tm.id, tm.user_id, p.email, p.full_name, tm.role, tm.is_active, tm.created_at
            FROM public.tenant_members tm
            INNER JOIN public.profiles p ON p.id = tm.user_id
            WHERE tm.tenant_id = @tenantId
            ORDER BY tm.created_at ASC;
            """;

        var members = new List<TenantMemberDto>();

        await using var connection = new NpgsqlConnection(_connectionString);
        await connection.OpenAsync(cancellationToken);

        await using var command = new NpgsqlCommand(sql, connection);
        command.Parameters.AddWithValue("tenantId", tenantId);

        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
        {
            members.Add(ReadMember(reader));
        }

        return members;
    }

    public async Task<UserProfile?> FindUserProfileByEmailAsync(
        string email,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            SELECT id, email, full_name, created_at
            FROM public.profiles
            WHERE LOWER(email) = LOWER(@email)
            LIMIT 1;
            """;

        await using var connection = new NpgsqlConnection(_connectionString);
        await connection.OpenAsync(cancellationToken);

        await using var command = new NpgsqlCommand(sql, connection);
        command.Parameters.AddWithValue("email", email);

        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        if (!await reader.ReadAsync(cancellationToken))
        {
            return null;
        }

        return new UserProfile
        {
            Id = reader.GetGuid(0),
            Email = reader.GetString(1),
            FullName = reader.IsDBNull(2) ? null : reader.GetString(2),
            CreatedAt = reader.GetFieldValue<DateTimeOffset>(3)
        };
    }

    public async Task<TenantMemberDto?> AddMemberAsync(
        Guid tenantId,
        UserProfile userProfile,
        string role, Guid actorId, string actorRole,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            INSERT INTO public.tenant_members (tenant_id, user_id, role, is_active)
            VALUES (@tenantId, @userId, @role, true)
            ON CONFLICT (tenant_id, user_id) DO NOTHING
            RETURNING id, created_at;
            """;

        await using var connection = new NpgsqlConnection(_connectionString);
        await connection.OpenAsync(cancellationToken);

        await using var transaction = await connection.BeginTransactionAsync(System.Data.IsolationLevel.ReadCommitted, cancellationToken);
        await LockTenantAsync(connection, transaction, tenantId, cancellationToken);
        var actorGrants = await VerifyActorAsync(connection, transaction, tenantId, actorId, actorRole, cancellationToken);
        await CheckAssignableAsync(connection, transaction, tenantId, role, actorGrants, cancellationToken);
        await using var command = new NpgsqlCommand(sql, connection, transaction);
        command.Parameters.AddWithValue("tenantId", tenantId);
        command.Parameters.AddWithValue("userId", userProfile.Id);
        command.Parameters.AddWithValue("role", role);

        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        if (!await reader.ReadAsync(cancellationToken))
        {
            return null;
        }

        var added = new TenantMemberDto(
            MemberId: reader.GetGuid(0),
            UserId: userProfile.Id,
            Email: userProfile.Email,
            FullName: userProfile.FullName,
            Role: role,
            IsActive: true,
            CreatedAt: reader.GetFieldValue<DateTimeOffset>(1));
        await reader.DisposeAsync();
        await AuditAsync(connection, transaction, tenantId, actorId, "member.added", added.MemberId, new { role }, cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return added;
    }

    public async Task<TenantMemberDto?> GetMemberByIdAsync(
        Guid tenantId,
        Guid memberId,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            SELECT tm.id, tm.user_id, p.email, p.full_name, tm.role, tm.is_active, tm.created_at
            FROM public.tenant_members tm
            INNER JOIN public.profiles p ON p.id = tm.user_id
            WHERE tm.tenant_id = @tenantId
              AND tm.id = @memberId
            LIMIT 1;
            """;

        await using var connection = new NpgsqlConnection(_connectionString);
        await connection.OpenAsync(cancellationToken);

        await using var command = new NpgsqlCommand(sql, connection);
        command.Parameters.AddWithValue("tenantId", tenantId);
        command.Parameters.AddWithValue("memberId", memberId);

        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        return await reader.ReadAsync(cancellationToken) ? ReadMember(reader) : null;
    }

    public async Task<int> CountActiveOwnersAsync(
        Guid tenantId,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            SELECT COUNT(*)
            FROM public.tenant_members
            WHERE tenant_id = @tenantId
              AND role = 'owner'
              AND is_active = true;
            """;

        await using var connection = new NpgsqlConnection(_connectionString);
        await connection.OpenAsync(cancellationToken);

        await using var command = new NpgsqlCommand(sql, connection);
        command.Parameters.AddWithValue("tenantId", tenantId);

        var count = await command.ExecuteScalarAsync(cancellationToken);
        return Convert.ToInt32(count);
    }

    public async Task UpdateMemberAsync(
        Guid tenantId,
        Guid memberId,
        string role,
        bool isActive, Guid actorId, string actorRole, TenantMemberDto expected,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            UPDATE public.tenant_members
            SET role = @role,
                is_active = @isActive
            WHERE id = @memberId
              AND tenant_id = @tenantId
              AND role = @expectedRole AND is_active = @expectedActive
              AND (role <> 'owner' OR NOT is_active OR (@role = 'owner' AND @isActive)
                   OR (SELECT COUNT(*) FROM public.tenant_members WHERE tenant_id = @tenantId AND role = 'owner' AND is_active) > 1);
            """;

        await using var connection = new NpgsqlConnection(_connectionString);
        await connection.OpenAsync(cancellationToken);

        await using var transaction = await connection.BeginTransactionAsync(System.Data.IsolationLevel.ReadCommitted, cancellationToken);
        await LockTenantAsync(connection, transaction, tenantId, cancellationToken);
        var actorGrants = await VerifyActorAsync(connection, transaction, tenantId, actorId, actorRole, cancellationToken);
        // Switching someone off hands out nothing, so an owner with fewer features can still do it.
        if (isActive || role != expected.Role || actorRole != AppRoles.Owner)
            await CheckAssignableAsync(connection, transaction, tenantId, role, actorGrants, cancellationToken);
        if (actorRole != AppRoles.Owner)
            await VerifyTargetGrantsAsync(connection, transaction, tenantId, memberId, actorGrants, cancellationToken);
        await using var command = new NpgsqlCommand(sql, connection, transaction);
        command.Parameters.AddWithValue("role", role);
        command.Parameters.AddWithValue("isActive", isActive);
        command.Parameters.AddWithValue("memberId", memberId);
        command.Parameters.AddWithValue("expectedRole", expected.Role);
        command.Parameters.AddWithValue("expectedActive", expected.IsActive);
        command.Parameters.AddWithValue("tenantId", tenantId);

        if (await command.ExecuteNonQueryAsync(cancellationToken) != 1)
            throw new MembershipMutationConflictException();

        await AuditAsync(connection, transaction, tenantId, actorId, "member.updated", memberId,
            new { previousRole = expected.Role, role, isActive }, cancellationToken);
        await transaction.CommitAsync(cancellationToken);
    }

    public async Task RemoveMemberAsync(
        Guid tenantId,
        Guid memberId, Guid actorId, string actorRole, TenantMemberDto expected,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            DELETE FROM public.tenant_members
            WHERE id = @memberId
              AND tenant_id = @tenantId
              AND role = @expectedRole AND is_active = @expectedActive
              AND (role <> 'owner' OR NOT is_active
                   OR (SELECT COUNT(*) FROM public.tenant_members WHERE tenant_id = @tenantId AND role = 'owner' AND is_active) > 1);
            """;

        await using var connection = new NpgsqlConnection(_connectionString);
        await connection.OpenAsync(cancellationToken);

        await using var transaction = await connection.BeginTransactionAsync(System.Data.IsolationLevel.ReadCommitted, cancellationToken);
        await LockTenantAsync(connection, transaction, tenantId, cancellationToken);
        var actorGrants = await VerifyActorAsync(connection, transaction, tenantId, actorId, actorRole, cancellationToken);
        if (actorRole != AppRoles.Owner)
            await VerifyTargetGrantsAsync(connection, transaction, tenantId, memberId, actorGrants, cancellationToken);
        await using var command = new NpgsqlCommand(sql, connection, transaction);
        command.Parameters.AddWithValue("memberId", memberId);
        command.Parameters.AddWithValue("expectedRole", expected.Role);
        command.Parameters.AddWithValue("expectedActive", expected.IsActive);
        command.Parameters.AddWithValue("tenantId", tenantId);

        if (await command.ExecuteNonQueryAsync(cancellationToken) != 1)
            throw new MembershipMutationConflictException();

        await AuditAsync(connection, transaction, tenantId, actorId, "member.removed", memberId,
            new { role = expected.Role, userId = expected.UserId }, cancellationToken);
        await transaction.CommitAsync(cancellationToken);
    }

    private static async Task<string[]> VerifyActorAsync(
        NpgsqlConnection connection, NpgsqlTransaction transaction, Guid tenantId, Guid actorId, string expectedRole, CancellationToken ct)
    {
        var actor = await ReadActorAsync(connection, transaction, tenantId, actorId, ct);
        if (actor is not { } current || current.Role != expectedRole || !current.Permissions.Contains(Permissions.MembersManage))
            throw new MembershipMutationConflictException();

        return current.Permissions;
    }

    private static async Task CheckAssignableAsync(NpgsqlConnection connection, NpgsqlTransaction transaction, Guid tenantId,
        string role, string[] actorGrants, CancellationToken ct)
    {
        await using var command = new NpgsqlCommand("""
            SELECT permission_keys FROM public.tenant_roles WHERE tenant_id = @tenant AND role_key = @role
            """, connection, transaction);
        command.Parameters.AddWithValue("tenant", tenantId);
        command.Parameters.AddWithValue("role", role);
        if (await command.ExecuteScalarAsync(ct) is not string[] grants)
            throw new RoleMutationException(400, "Invalid role specified.");
        EnsureDelegable(actorGrants, grants);
    }

    private static async Task VerifyTargetGrantsAsync(NpgsqlConnection connection, NpgsqlTransaction transaction, Guid tenantId,
        Guid memberId, string[] actorGrants, CancellationToken ct)
    {
        await using var command = new NpgsqlCommand("""
            SELECT hospitality_private.effective_permissions(id) FROM public.tenant_members
            WHERE tenant_id = @tenant AND id = @member
            """, connection, transaction);
        command.Parameters.AddWithValue("tenant", tenantId);
        command.Parameters.AddWithValue("member", memberId);
        if (await command.ExecuteScalarAsync(ct) is not string[] grants)
            throw new MembershipMutationConflictException();
        EnsureDelegable(actorGrants, grants);
    }

    private static async Task LockTenantAsync(NpgsqlConnection connection, NpgsqlTransaction transaction, Guid tenantId, CancellationToken ct)
    {
        await using var command = new NpgsqlCommand(
            "SELECT id FROM public.tenants WHERE id = @tenantId AND is_active FOR UPDATE", connection, transaction);
        command.Parameters.AddWithValue("tenantId", tenantId);
        if (await command.ExecuteScalarAsync(ct) is null)
            throw new MembershipMutationConflictException();
    }

    private static TenantMemberDto ReadMember(NpgsqlDataReader reader) =>
        new(
            MemberId: reader.GetGuid(0),
            UserId: reader.GetGuid(1),
            Email: reader.GetString(2),
            FullName: reader.IsDBNull(3) ? null : reader.GetString(3),
            Role: reader.GetString(4),
            IsActive: reader.GetBoolean(5),
            CreatedAt: reader.GetFieldValue<DateTimeOffset>(6));
}
