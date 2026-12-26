using Npgsql;

namespace HospitalityOS.Api.Authorization;

/// <summary>The sign-in history owners read. It records who, how and where, never a PIN or password.</summary>
public static class SignInLog
{
    public const int KeepDays = 90;

    public static async Task AddAsync(NpgsqlConnection c, NpgsqlTransaction? tx, Guid member, string kind, string method,
        string device, Guid? outlet, CancellationToken ct)
    {
        // Without a chosen outlet, someone who works at one outlet was at that one.
        await using var cmd = new NpgsqlCommand($"""
            DELETE FROM hospitality_private.sign_in_event WHERE at < now() - interval '{KeepDays} days'
                AND tenant_id = (SELECT tenant_id FROM public.tenant_members WHERE id = @member);
            INSERT INTO hospitality_private.sign_in_event(tenant_id, member_id, kind, method, device, outlet_id)
            SELECT m.tenant_id, m.id, @kind, @method, @device, COALESCE(@outlet,
                (SELECT (array_agg(a.outlet_id))[1] FROM public.staff_outlet_assignments a
                  WHERE a.tenant_id = m.tenant_id AND a.member_id = m.id HAVING count(*) = 1))
            FROM public.tenant_members m WHERE m.id = @member
            """, c, tx);
        cmd.Parameters.AddWithValue("member", member);
        cmd.Parameters.AddWithValue("kind", kind);
        cmd.Parameters.AddWithValue("method", method);
        cmd.Parameters.AddWithValue("device", device);
        cmd.Parameters.AddWithValue("outlet", NpgsqlTypes.NpgsqlDbType.Uuid, (object?)outlet ?? DBNull.Value);
        await cmd.ExecuteNonQueryAsync(ct);
    }
}
