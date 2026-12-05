using HospitalityOS.Application.Abstractions.Admin;
using HospitalityOS.Application.DTOs.Admin;
using HospitalityOS.Domain.Constants;
using HospitalityOS.Domain.Entities;
using Microsoft.Extensions.Configuration;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed class PlatformAdminRepository : IPlatformAdminRepository
{
    private readonly string _connectionString;

    public PlatformAdminRepository(IConfiguration configuration)
    {
        _connectionString = configuration.GetConnectionString("DefaultConnection")
            ?? throw new InvalidOperationException(
                "ConnectionStrings:DefaultConnection must be configured.");
    }

    public async Task<bool> IsPlatformAdminAsync(
        Guid userId,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            SELECT EXISTS (
                SELECT 1
                FROM public.platform_admins
                WHERE user_id = @userId
            );
            """;

        await using var connection = new NpgsqlConnection(_connectionString);
        await connection.OpenAsync(cancellationToken);

        await using var command = new NpgsqlCommand(sql, connection);
        command.Parameters.AddWithValue("userId", userId);

        var result = await command.ExecuteScalarAsync(cancellationToken);
        return result is true;
    }

    public async Task<IReadOnlyList<RestaurantSummaryDto>> GetAllRestaurantsAsync(
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            SELECT
                t.id,
                t.name,
                t.slug,
                t.is_active,
                COUNT(tm.id) FILTER (WHERE tm.is_active = true)::int AS active_member_count,
                t.created_at
            FROM public.tenants t
            LEFT JOIN public.tenant_members tm ON tm.tenant_id = t.id
            GROUP BY t.id, t.name, t.slug, t.is_active, t.created_at
            ORDER BY t.created_at DESC;
            """;

        var list = new List<RestaurantSummaryDto>();

        await using var connection = new NpgsqlConnection(_connectionString);
        await connection.OpenAsync(cancellationToken);

        await using var command = new NpgsqlCommand(sql, connection);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);

        while (await reader.ReadAsync(cancellationToken))
        {
            list.Add(new RestaurantSummaryDto(
                TenantId: reader.GetGuid(0),
                Name: reader.GetString(1),
                Slug: reader.GetString(2),
                IsActive: reader.GetBoolean(3),
                ActiveMemberCount: reader.GetInt32(4),
                CreatedAt: reader.GetFieldValue<DateTimeOffset>(5)));
        }

        return list;
    }

    public async Task<IReadOnlyList<RegisteredAdminDto>> GetRegisteredAdminsAsync(
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            SELECT
                tm.id,
                tm.user_id,
                COALESCE(
                    NULLIF(p.full_name, ''),
                    NULLIF(u.raw_user_meta_data ->> 'full_name', ''),
                    split_part(COALESCE(NULLIF(p.email, ''), u.email, ''), '@', 1)
                ) AS display_name,
                COALESCE(NULLIF(p.email, ''), u.email, '') AS email,
                tm.role,
                tm.is_active,
                t.id,
                t.name,
                t.slug,
                tm.created_at
            FROM public.tenant_members tm
            INNER JOIN public.tenants t ON t.id = tm.tenant_id
            LEFT JOIN public.profiles p ON p.id = tm.user_id
            LEFT JOIN auth.users u ON u.id = tm.user_id
            WHERE tm.role IN ('owner', 'admin')
            ORDER BY tm.created_at DESC;
            """;

        var list = new List<RegisteredAdminDto>();

        await using var connection = new NpgsqlConnection(_connectionString);
        await connection.OpenAsync(cancellationToken);

        await using var command = new NpgsqlCommand(sql, connection);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);

        while (await reader.ReadAsync(cancellationToken))
        {
            list.Add(new RegisteredAdminDto(
                MembershipId: reader.GetGuid(0),
                UserId: reader.GetGuid(1),
                Name: reader.GetString(2),
                Email: reader.GetString(3),
                Role: reader.GetString(4),
                IsActive: reader.GetBoolean(5),
                TenantId: reader.GetGuid(6),
                TenantName: reader.GetString(7),
                TenantSlug: reader.GetString(8),
                CreatedAt: reader.GetFieldValue<DateTimeOffset>(9)));
        }

        return list;
    }

    public async Task<bool> SlugExistsAsync(
        string slug,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            SELECT EXISTS (
                SELECT 1
                FROM public.tenants
                WHERE LOWER(slug) = LOWER(@slug)
            );
            """;

        await using var connection = new NpgsqlConnection(_connectionString);
        await connection.OpenAsync(cancellationToken);

        await using var command = new NpgsqlCommand(sql, connection);
        command.Parameters.AddWithValue("slug", slug);

        var result = await command.ExecuteScalarAsync(cancellationToken);
        return result is true;
    }

    public async Task<UserProfile?> FindUserProfileByEmailAsync(
        string email,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            SELECT id, COALESCE(email, ''), raw_user_meta_data ->> 'full_name', created_at
            FROM auth.users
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

    public async Task<RestaurantSummaryDto> CreateRestaurantWithOwnerAsync(
        string name,
        string slug,
        Guid ownerUserId,
        string? ownerName = null,
        CancellationToken cancellationToken = default)
    {
        await using var connection = new NpgsqlConnection(_connectionString);
        await connection.OpenAsync(cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);

        const string syncProfileSql = """
            INSERT INTO public.profiles (id, email, full_name)
            SELECT id, COALESCE(email, ''), NULLIF(@fullName, '')
            FROM auth.users
            WHERE id = @userId
            ON CONFLICT (id) DO UPDATE
            SET email = EXCLUDED.email,
                full_name = COALESCE(EXCLUDED.full_name, public.profiles.full_name);
            """;

        await using (var syncCmd = new NpgsqlCommand(syncProfileSql, connection, transaction))
        {
            syncCmd.Parameters.AddWithValue("userId", ownerUserId);
            syncCmd.Parameters.AddWithValue("fullName", (object?)ownerName?.Trim() ?? string.Empty);
            await syncCmd.ExecuteNonQueryAsync(cancellationToken);
        }

        const string insertTenantSql = """
            INSERT INTO public.tenants (name, slug, is_active)
            VALUES (@name, @slug, true)
            RETURNING id, created_at;
            """;

        Guid tenantId;
        DateTimeOffset createdAt;

        await using (var tenantCmd = new NpgsqlCommand(insertTenantSql, connection, transaction))
        {
            tenantCmd.Parameters.AddWithValue("name", name);
            tenantCmd.Parameters.AddWithValue("slug", slug);

            await using var reader = await tenantCmd.ExecuteReaderAsync(cancellationToken);
            await reader.ReadAsync(cancellationToken);
            tenantId = reader.GetGuid(0);
            createdAt = reader.GetFieldValue<DateTimeOffset>(1);
        }

        const string insertOwnerSql = """
            INSERT INTO public.tenant_members (tenant_id, user_id, role, is_active)
            VALUES (@tenantId, @userId, @role, true);
            """;

        await using (var ownerCmd = new NpgsqlCommand(insertOwnerSql, connection, transaction))
        {
            ownerCmd.Parameters.AddWithValue("tenantId", tenantId);
            ownerCmd.Parameters.AddWithValue("userId", ownerUserId);
            ownerCmd.Parameters.AddWithValue("role", AppRoles.Owner);
            await ownerCmd.ExecuteNonQueryAsync(cancellationToken);
        }

        await transaction.CommitAsync(cancellationToken);

        return new RestaurantSummaryDto(
            TenantId: tenantId,
            Name: name,
            Slug: slug,
            IsActive: true,
            ActiveMemberCount: 1,
            CreatedAt: createdAt);
    }

    public async Task<RestaurantSummaryDto?> UpdateRestaurantStatusAsync(
        Guid tenantId,
        bool isActive,
        CancellationToken cancellationToken = default)
    {
        const string sql = """
            UPDATE public.tenants
            SET is_active = @isActive,
                updated_at = now()
            WHERE id = @tenantId;

            SELECT
                t.id,
                t.name,
                t.slug,
                t.is_active,
                COUNT(tm.id) FILTER (WHERE tm.is_active = true)::int AS active_member_count,
                t.created_at
            FROM public.tenants t
            LEFT JOIN public.tenant_members tm ON tm.tenant_id = t.id
            WHERE t.id = @tenantId
            GROUP BY t.id, t.name, t.slug, t.is_active, t.created_at;
            """;

        await using var connection = new NpgsqlConnection(_connectionString);
        await connection.OpenAsync(cancellationToken);

        await using var command = new NpgsqlCommand(sql, connection);
        command.Parameters.AddWithValue("isActive", isActive);
        command.Parameters.AddWithValue("tenantId", tenantId);

        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        if (!await reader.ReadAsync(cancellationToken))
        {
            return null;
        }

        return new RestaurantSummaryDto(
            TenantId: reader.GetGuid(0),
            Name: reader.GetString(1),
            Slug: reader.GetString(2),
            IsActive: reader.GetBoolean(3),
            ActiveMemberCount: reader.GetInt32(4),
            CreatedAt: reader.GetFieldValue<DateTimeOffset>(5));
    }
}
