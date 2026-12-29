using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using HospitalityOS.Application.Abstractions.Audit;
using HospitalityOS.Domain.Constants;
using Npgsql;
using NpgsqlTypes;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed class AuditLogRepository(IDbConnectionFactory db) : IAuditLogRepository
{
    private static readonly TimeSpan India = TimeSpan.FromMinutes(330);

    public async Task<AuditScope?> RestaurantScopeAsync(Guid tenantId, Guid userId, bool toExport = false, CancellationToken ct = default)
    {
        await using var connection = await db.OpenConnectionAsync(ct);
        await using var command = new NpgsqlCommand("""
            SELECT m.role IN ('owner', 'admin') AND @needs <@ hospitality_private.effective_permissions(m.id),
                ARRAY(SELECT a.outlet_id FROM public.staff_outlet_assignments a
                    JOIN public.outlets o ON o.id = a.outlet_id AND o.tenant_id = a.tenant_id
                    WHERE a.tenant_id = m.tenant_id AND a.member_id = m.id AND m.role NOT IN ('owner', 'admin')
                      AND @needs <@ hospitality_private.effective_permissions(m.id, a.outlet_id))
            FROM public.tenant_members m
            JOIN public.tenants t ON t.id = m.tenant_id AND t.is_active
            WHERE m.tenant_id = @tenant AND m.user_id = @user AND m.is_active
            """, connection);
        command.Parameters.AddWithValue("tenant", tenantId);
        command.Parameters.AddWithValue("user", userId);
        command.Parameters.AddWithValue("needs", toExport ? new[] { Permissions.AuditRead, Permissions.AuditExport } : [Permissions.AuditRead]);
        await using var reader = await command.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct)) return null;
        if (reader.GetBoolean(0)) return new AuditScope(tenantId);
        var outlets = reader.GetFieldValue<Guid[]>(1);
        return outlets.Length == 0 ? null : new AuditScope(tenantId, outlets);
    }

    public async Task<AuditPage> SearchAsync(AuditScope scope, AuditQuery query, CancellationToken ct = default)
    {
        await using var connection = await db.OpenConnectionAsync(ct);
        await using var command = new NpgsqlCommand("", connection);
        var where = Within(command, scope, query);
        var hidesPlatform = scope.TenantId is not null;
        const string seenName = "CASE WHEN @hidesPlatform AND e.actor_kind = 'platform' THEN 'Platform team' ELSE e.actor_name END";
        // Every word has to appear somewhere in the entry, in any order.
        var words = (query.Search ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries).Select(Pattern).ToArray();
        if (words.Length > 0)
        {
            where.Add($"""
                concat_ws(' ', {seenName}, e.actor_role, e.subject_name, e.outlet_name, e.tenant_name, translate(e.action, '._', '  '),
                    e.reason, CASE WHEN NOT (@hidesPlatform AND e.actor_kind = 'platform') THEN e.device END, e.details::text) ILIKE ALL(@words)
                """);
            command.Parameters.AddWithValue("words", words);
        }
        if (ReadCursor(query.Cursor) is var (at, id))
        {
            where.Add("(e.at, e.id) < (@beforeAt, @beforeId)");
            command.Parameters.AddWithValue("beforeAt", at);
            command.Parameters.AddWithValue("beforeId", id);
        }
        command.Parameters.AddWithValue("hidesPlatform", hidesPlatform);
        command.Parameters.AddWithValue("limit", query.Limit + 1);
        command.CommandText = $"""
            SELECT e.id, e.at, e.category, e.action, e.tenant_id, e.tenant_name, e.outlet_id, e.outlet_name, e.actor_kind,
                CASE WHEN NOT (@hidesPlatform AND e.actor_kind = 'platform') THEN e.actor_id END, {seenName}, e.actor_role,
                e.subject_id, e.subject_name, e.details::text, e.reason,
                CASE WHEN NOT (@hidesPlatform AND e.actor_kind = 'platform') THEN e.device END, e.imported
            FROM hospitality_private.audit_event e
            WHERE {string.Join(" AND ", where)}
            ORDER BY e.at DESC, e.id DESC LIMIT @limit
            """;

        var entries = new List<AuditEntry>();
        await using var reader = await command.ExecuteReaderAsync(ct);
        Guid? Id(int i) => reader.IsDBNull(i) ? null : reader.GetGuid(i);
        string? Text(int i) => reader.IsDBNull(i) ? null : reader.GetString(i);
        while (await reader.ReadAsync(ct))
        {
            using var details = JsonDocument.Parse(reader.GetString(14));
            entries.Add(new AuditEntry(
                reader.GetInt64(0), reader.GetFieldValue<DateTimeOffset>(1), reader.GetString(2), reader.GetString(3),
                Id(4), Text(5), Id(6), Text(7), reader.GetString(8), Id(9), Text(10), Text(11), Id(12), Text(13),
                details.RootElement.Clone(), Text(15), Text(16), reader.GetBoolean(17)));
        }
        if (entries.Count <= query.Limit) return new AuditPage(entries, null);
        entries.RemoveAt(entries.Count - 1);
        var last = entries[^1];
        return new AuditPage(entries, string.Create(CultureInfo.InvariantCulture, $"{last.At.UtcTicks}-{last.Id}"));
    }

    public async Task<IReadOnlyList<AuditPersonCount>> PeopleAsync(AuditScope scope, AuditQuery query, CancellationToken ct = default)
    {
        await using var connection = await db.OpenConnectionAsync(ct);
        await using var command = new NpgsqlCommand("", connection);
        var where = Within(command, scope, query);
        // A restaurant is told that the platform team did something, not who on it.
        if (scope.TenantId is not null) where.Add("e.actor_kind <> 'platform'");
        command.CommandText = $"""
            SELECT e.actor_id, COALESCE((array_agg(e.actor_name ORDER BY e.id DESC) FILTER (WHERE e.actor_name IS NOT NULL))[1], 'No name'),
                count(*) FILTER (WHERE e.action IN ('item.cancelled', 'order.cancelled')),
                count(*) FILTER (WHERE e.action = 'bill.discounted'),
                COALESCE(sum((e.details->>'discountMinor')::bigint) FILTER (WHERE e.action = 'bill.discounted'), 0)::bigint,
                count(*) FILTER (WHERE e.action IN ('refund.requested', 'void.requested', 'comp.requested', 'bill.complimentary')),
                COALESCE(sum(COALESCE(e.details->>'amountMinor', e.details->>'valueMinor')::bigint) FILTER (WHERE e.action IN ('refund.requested', 'void.requested', 'comp.requested', 'bill.complimentary')), 0)::bigint,
                count(*) FILTER (WHERE e.action IN ('bill.reprinted', 'kitchen_ticket.reprinted'))
            FROM hospitality_private.audit_event e
            WHERE {string.Join(" AND ", where)} AND e.actor_id IS NOT NULL
              AND e.action IN ('item.cancelled', 'order.cancelled', 'bill.discounted', 'refund.requested', 'void.requested', 'comp.requested', 'bill.complimentary',
                  'bill.reprinted', 'kitchen_ticket.reprinted')
            GROUP BY e.actor_id ORDER BY count(*) DESC, 2, 1 LIMIT 50
            """;
        var people = new List<AuditPersonCount>();
        await using var reader = await command.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
            people.Add(new AuditPersonCount(reader.GetGuid(0), reader.GetString(1), reader.GetInt64(2), reader.GetInt64(3), reader.GetInt64(4),
                reader.GetInt64(5), reader.GetInt64(6), reader.GetInt64(7)));
        return people;
    }

    public async Task<AuditFilterOptions> FilterOptionsAsync(AuditScope scope, Guid? tenantId, CancellationToken ct = default)
    {
        await using var connection = await db.OpenConnectionAsync(ct);
        await using var command = new NpgsqlCommand("""
            SELECT 'restaurant', t.id, t.name FROM public.tenants t WHERE @platform
            UNION ALL
            SELECT 'outlet', o.id, o.name FROM public.outlets o
            WHERE o.tenant_id = @tenant AND (@outlets IS NULL OR o.id = ANY(@outlets))
            UNION ALL
            -- With no restaurant chosen, the Super Admin picks from the people who run one, and the Super Admins.
            SELECT DISTINCT 'person', m.user_id, COALESCE(NULLIF(p.full_name, ''), s.employee_id, NULLIF(p.email, ''), 'No name')
            FROM public.tenant_members m
            LEFT JOIN public.profiles p ON p.id = m.user_id
            LEFT JOIN hospitality_private.staff_pin s ON s.member_id = m.id
            WHERE CASE WHEN @tenant IS NULL THEN @platform AND m.role IN ('owner', 'admin') ELSE m.tenant_id = @tenant END
              AND (@outlets IS NULL OR EXISTS (SELECT FROM public.staff_outlet_assignments a
                  WHERE a.member_id = m.id AND a.outlet_id = ANY(@outlets)))
            UNION
            SELECT 'person', a.user_id, COALESCE(hospitality_private.person_name(a.user_id, NULL), 'No name')
            FROM public.platform_admins a WHERE @platform
            ORDER BY 1, 3
            """, connection);
        command.Parameters.AddWithValue("platform", scope.TenantId is null);
        command.Parameters.AddWithValue("tenant", NpgsqlDbType.Uuid, (object?)(scope.TenantId ?? tenantId) ?? DBNull.Value);
        command.Parameters.AddWithValue("outlets", NpgsqlDbType.Array | NpgsqlDbType.Uuid, (object?)scope.OutletIds?.ToArray() ?? DBNull.Value);
        var options = new List<(string Kind, AuditOption Option)>();
        await using var reader = await command.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
            options.Add((reader.GetString(0), new AuditOption(reader.GetGuid(1), reader.GetString(2))));
        // One person can run several restaurants, under more than one name.
        AuditOption[] Of(string kind) => options.Where(o => o.Kind == kind).Select(o => o.Option).DistinctBy(o => o.Id).ToArray();
        return new AuditFilterOptions(Of("restaurant"), Of("outlet"), Of("person"));
    }

    public Task RecordLogViewedAsync(Guid actorId, Guid? tenantId, CancellationToken ct = default) =>
        ExecuteAsync("""
            SELECT hospitality_private.write_audit('log', 'log.viewed', @tenant, NULL, 'platform', @actor,
                p_source => concat_ws(':', 'log_viewed', @actor, @tenant, to_char(now(), 'YYYYMMDDHH24')))
            """, command =>
        {
            command.Parameters.AddWithValue("actor", actorId);
            command.Parameters.AddWithValue("tenant", NpgsqlDbType.Uuid, (object?)tenantId ?? DBNull.Value);
        }, ct);

    public Task RecordLogExportedAsync(AuditScope scope, Guid actorId, AuditQuery query, int rows, CancellationToken ct = default) =>
        ExecuteAsync("""
            SELECT hospitality_private.write_audit('log', 'log.exported', @tenant, @outlet, @kind, @actor,
                p_details => jsonb_build_object('firstDay', @first::text, 'lastDay', @last::text, 'rowCount', @rows))
            """, command =>
        {
            command.Parameters.AddWithValue("kind", scope.TenantId is null ? "platform" : "member");
            command.Parameters.AddWithValue("actor", actorId);
            command.Parameters.AddWithValue("tenant", NpgsqlDbType.Uuid, (object?)(scope.TenantId ?? query.TenantId) ?? DBNull.Value);
            command.Parameters.AddWithValue("outlet", NpgsqlDbType.Uuid, (object?)query.OutletId ?? DBNull.Value);
            command.Parameters.AddWithValue("first", query.From.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture));
            command.Parameters.AddWithValue("last", query.To.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture));
            command.Parameters.AddWithValue("rows", rows);
        }, ct);

    public Task RecordCustomerViewedAsync(
        Guid tenantId, Guid outletId, Guid actorId, Guid customerId, CancellationToken ct = default) =>
        ExecuteAsync("""
            SELECT hospitality_private.write_audit('customers', 'customer.viewed', @tenant, @outlet, 'member', @actor,
                p_details => jsonb_build_object('customerId', @customer),
                p_source => concat_ws(':', 'customer_viewed', @tenant, @actor, @customer, floor(extract(epoch FROM now()) / 600)))
            """, command =>
        {
            command.Parameters.AddWithValue("tenant", tenantId);
            command.Parameters.AddWithValue("outlet", outletId);
            command.Parameters.AddWithValue("actor", actorId);
            command.Parameters.AddWithValue("customer", customerId);
        }, ct);

    public async Task RecordBillReprintedAsync(Guid tenantId, Guid outletId, Guid actorId, Guid billId, CancellationToken ct = default)
    {
        try
        {
            await ExecuteAsync("""
                SELECT hospitality_private.write_audit('money', 'bill.reprinted', b.tenant_id, b.outlet_id,
                    hospitality_private.acting_kind(@actor), @actor, p_subject_name => b.bill_number,
                    p_details => jsonb_build_object('totalMinor', b.total_minor))
                FROM public.restaurant_bills b WHERE b.id = @bill AND b.tenant_id = @tenant AND b.outlet_id = @outlet
                """, command =>
            {
                command.Parameters.AddWithValue("tenant", tenantId);
                command.Parameters.AddWithValue("outlet", outletId);
                command.Parameters.AddWithValue("actor", actorId);
                command.Parameters.AddWithValue("bill", billId);
            }, ct);
        }
        catch (PostgresException error) when (error is { SqlState: PostgresErrorCodes.CheckViolation, ConstraintName: "audit_event_category_check" })
        {
            // The app can go live before the log accepts money entries.
        }
    }

    public Task RecordSuperAdminSignInAsync(
        Guid userId, string kind, string method, string? device, string? sessionId = null, CancellationToken ct = default) =>
        ExecuteAsync("""
            SELECT hospitality_private.write_audit('sign_in', 'sign_in.' || @kind, NULL, NULL, 'platform', a.user_id, a.user_id,
                p_details => jsonb_build_object('method', @method), p_device => @device, p_source => @source)
            FROM public.platform_admins a WHERE a.user_id = @user
            """, command =>
        {
            command.Parameters.AddWithValue("user", userId);
            command.Parameters.AddWithValue("kind", kind);
            command.Parameters.AddWithValue("method", method);
            command.Parameters.AddWithValue("device", (object?)device ?? DBNull.Value).NpgsqlDbType = NpgsqlDbType.Text;
            // The session id itself stays out of the log.
            var source = sessionId is null ? null
                : "super_admin_sign_in:" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(sessionId)));
            command.Parameters.AddWithValue("source", (object?)source ?? DBNull.Value).NpgsqlDbType = NpgsqlDbType.Text;
        }, ct);

    public Task RecordFailedPasswordAsync(string email, string? device, CancellationToken ct = default) =>
        ExecuteAsync("""
            WITH person AS (
                SELECT u.id FROM hospitality_private.login_user u WHERE lower(u.email) = lower(@email)
                  AND (SELECT count(DISTINCT e.at) FROM hospitality_private.audit_event e
                       WHERE e.actor_id = u.id AND e.action = 'sign_in.wrong_password' AND e.at > now() - interval '1 hour') < 10
                LIMIT 1),
            places AS (
                SELECT p.id, m.tenant_id, 'member' AS kind FROM person p JOIN public.tenant_members m ON m.user_id = p.id AND m.is_active
                UNION ALL
                SELECT p.id, NULL, 'platform' FROM person p JOIN public.platform_admins a ON a.user_id = p.id)
            SELECT hospitality_private.write_audit('sign_in', 'sign_in.wrong_password', tenant_id, NULL, kind, id, id,
                p_details => '{"method": "password", "reportedByApp": true}', p_device => @device)
            FROM places
            """, command =>
        {
            command.Parameters.AddWithValue("email", email.Trim());
            command.Parameters.AddWithValue("device", (object?)device ?? DBNull.Value).NpgsqlDbType = NpgsqlDbType.Text;
        }, ct);

    private async Task ExecuteAsync(string sql, Action<NpgsqlCommand> bind, CancellationToken ct)
    {
        await using var connection = await db.OpenConnectionAsync(ct);
        await using var command = new NpgsqlCommand(sql, connection);
        bind(command);
        try
        {
            await command.ExecuteNonQueryAsync(ct);
        }
        catch (PostgresException error) when (error.SqlState is PostgresErrorCodes.UndefinedFunction or PostgresErrorCodes.UndefinedTable)
        {
            // The app can go live before the activity log's database script has been run.
        }
    }

    /// <summary>The entries a reader may see that match every filter except the search words.</summary>
    private static List<string> Within(NpgsqlCommand command, AuditScope scope, AuditQuery query)
    {
        var where = new List<string> { "e.at >= @from", "e.at < @until" };
        void Filter(string condition, string name, object? value)
        {
            if (value is null) return;
            where.Add(condition);
            command.Parameters.AddWithValue(name, value);
        }

        command.Parameters.AddWithValue("from", StartOf(query.From));
        command.Parameters.AddWithValue("until", StartOf(query.To.AddDays(1)));
        Filter("e.tenant_id = @tenant", "tenant", scope.TenantId ?? query.TenantId);
        Filter("e.outlet_id = ANY(@outlets)", "outlets", scope.OutletIds?.ToArray());
        Filter("e.outlet_id = @outlet", "outlet", query.OutletId);
        // A restaurant is told that the platform team did something, not who on it.
        Filter(scope.TenantId is not null
            ? "((e.actor_id = @person AND e.actor_kind <> 'platform') OR e.subject_id = @person)"
            : "(e.actor_id = @person OR e.subject_id = @person)", "person", query.PersonId);
        Filter("e.category = @category", "category", query.Category);
        return where;
    }

    private static DateTime StartOf(DateOnly day) => new DateTimeOffset(day.ToDateTime(TimeOnly.MinValue), India).UtcDateTime;

    private static string Pattern(string word) =>
        "%" + word.Replace("\\", "\\\\").Replace("%", "\\%").Replace("_", "\\_") + "%";

    private static (DateTime At, long Id)? ReadCursor(string? cursor)
    {
        var parts = cursor?.Split('-');
        return parts is [var ticks, var id]
            && long.TryParse(ticks, NumberStyles.None, CultureInfo.InvariantCulture, out var at) && at <= DateTime.MaxValue.Ticks
            && long.TryParse(id, NumberStyles.None, CultureInfo.InvariantCulture, out var before)
            ? (new DateTime(at, DateTimeKind.Utc), before) : null;
    }
}
