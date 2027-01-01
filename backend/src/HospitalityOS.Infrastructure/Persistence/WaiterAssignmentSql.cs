using HospitalityOS.Application.Abstractions.Tenancy;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

/// <summary>Looks up floor staff and the waiter named on a dining session.</summary>
internal static class WaiterAssignmentSql
{
    internal const string NameSql = """
        COALESCE(NULLIF(btrim(pr.full_name), ''), NULLIF(btrim(pr.email), ''), initcap(replace(m.role, '_', ' ')))
        """;

    internal static async Task<IReadOnlyList<FloorWaiter>> ListAsync(NpgsqlConnection c, NpgsqlTransaction tx, Guid tenant, Guid outlet, CancellationToken ct)
    {
        await using var cmd = new NpgsqlCommand($"""
            SELECT m.id, {NameSql}, m.role
            FROM public.tenant_members m
            LEFT JOIN public.profiles pr ON pr.id=m.user_id
            WHERE m.tenant_id=@tenant AND m.is_active
              AND m.role IN ('waiter','manager','cashier','owner','admin')
              AND (m.role IN ('owner','admin') OR EXISTS (
                    SELECT 1 FROM public.staff_outlet_assignments a
                    WHERE a.tenant_id=m.tenant_id AND a.member_id=m.id AND a.outlet_id=@outlet))
            ORDER BY 2, m.id
            """, c, tx);
        cmd.Parameters.AddWithValue("tenant", tenant);
        cmd.Parameters.AddWithValue("outlet", outlet);
        var rows = new List<FloorWaiter>();
        await using var rd = await cmd.ExecuteReaderAsync(ct);
        while (await rd.ReadAsync(ct))
            rows.Add(new(rd.GetGuid(0), rd.GetString(1), rd.GetString(2)));
        return rows;
    }

    internal static async Task<bool> AllowedAsync(NpgsqlConnection c, NpgsqlTransaction tx, Guid tenant, Guid outlet, Guid member, CancellationToken ct)
    {
        await using var cmd = new NpgsqlCommand("""
            SELECT 1 FROM public.tenant_members m
            WHERE m.id=@member AND m.tenant_id=@tenant AND m.is_active
              AND m.role IN ('waiter','manager','cashier','owner','admin')
              AND (m.role IN ('owner','admin') OR EXISTS (
                    SELECT 1 FROM public.staff_outlet_assignments a
                    WHERE a.tenant_id=m.tenant_id AND a.member_id=m.id AND a.outlet_id=@outlet))
            """, c, tx);
        cmd.Parameters.AddWithValue("member", member);
        cmd.Parameters.AddWithValue("tenant", tenant);
        cmd.Parameters.AddWithValue("outlet", outlet);
        return await cmd.ExecuteScalarAsync(ct) is not null;
    }

    internal static async Task<(Guid? MemberId, string? Name)> ReadAsync(NpgsqlConnection c, NpgsqlTransaction tx, Guid tenant, Guid outlet, Guid session, CancellationToken ct)
    {
        await using var cmd = new NpgsqlCommand($"""
            SELECT NULLIF(to_jsonb(s)->>'waiter_member_id','')::uuid, {NameSql}
            FROM public.dining_sessions s
            LEFT JOIN public.tenant_members m ON m.id=NULLIF(to_jsonb(s)->>'waiter_member_id','')::uuid AND m.tenant_id=s.tenant_id
            LEFT JOIN public.profiles pr ON pr.id=m.user_id
            WHERE s.id=@session AND s.tenant_id=@tenant AND s.outlet_id=@outlet
            """, c, tx);
        cmd.Parameters.AddWithValue("session", session);
        cmd.Parameters.AddWithValue("tenant", tenant);
        cmd.Parameters.AddWithValue("outlet", outlet);
        await using var rd = await cmd.ExecuteReaderAsync(ct);
        if (!await rd.ReadAsync(ct) || rd.IsDBNull(0)) return (null, null);
        return (rd.GetGuid(0), rd.IsDBNull(1) ? null : rd.GetString(1));
    }
}
