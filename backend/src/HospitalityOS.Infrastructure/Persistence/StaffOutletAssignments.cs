using HospitalityOS.Application.Abstractions.Tenancy;
using Microsoft.Extensions.Configuration;
using Npgsql;
namespace HospitalityOS.Infrastructure.Persistence;
public sealed class StaffOutletAssignments(IConfiguration configuration) : IStaffOutletAssignments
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
        cmd.Parameters.AddWithValue("tenant",tenantId);
        cmd.Parameters.AddWithValue("user",userId);
        var ids = new List<Guid>();
        try {
            await using var reader = await cmd.ExecuteReaderAsync(ct);
            while(await reader.ReadAsync(ct)) ids.Add(reader.GetGuid(0));
        } catch(PostgresException ex) when(ex.SqlState=="42P01") { return Array.Empty<Guid>(); }
        return ids.ToArray();
    }
    public async Task<Guid[]?> GetAsync(Guid tenantId, Guid memberId, CancellationToken ct)
    {
        await using var db = Connect();
        await db.OpenAsync(ct);
        await using var cmd = new NpgsqlCommand("""
            SELECT a.outlet_id FROM public.tenant_members m
            LEFT JOIN public.staff_outlet_assignments a ON a.member_id=m.id AND a.tenant_id=m.tenant_id
            WHERE m.id=@member AND m.tenant_id=@tenant AND m.role <> 'owner'
            ORDER BY a.outlet_id
            """, db);
        cmd.Parameters.AddWithValue("tenant",tenantId);
        cmd.Parameters.AddWithValue("member",memberId);
        await using var reader = await cmd.ExecuteReaderAsync(ct);
        var ids = new List<Guid>();
        var found = false;
        while(await reader.ReadAsync(ct)) { found=true; if(!reader.IsDBNull(0)) ids.Add(reader.GetGuid(0)); }
        return found ? ids.ToArray() : null;
    }
    public async Task<bool> ReplaceAsync(Guid tenantId, Guid actorId, Guid memberId, Guid[] outletIds, CancellationToken ct)
    {
        await using var db = Connect();
        await db.OpenAsync(ct);
        await using var tx = await db.BeginTransactionAsync(ct);
        NpgsqlCommand Command(string sql) {
            var cmd = new NpgsqlCommand(sql,db,tx);
            cmd.Parameters.AddWithValue("tenant",tenantId);
            cmd.Parameters.AddWithValue("member",memberId);
            cmd.Parameters.AddWithValue("ids",outletIds);
            cmd.Parameters.AddWithValue("actor",actorId);
            return cmd;
        }
        await using(var tenant = Command("SELECT id FROM public.tenants WHERE id=@tenant AND is_active FOR UPDATE"))
            if(await tenant.ExecuteScalarAsync(ct) is null) throw new MembershipMutationConflictException();
        await using(var actor = Command("SELECT id FROM public.tenant_members WHERE tenant_id=@tenant AND user_id=@actor AND is_active AND role='owner' FOR UPDATE"))
            if(await actor.ExecuteScalarAsync(ct) is null) throw new MembershipMutationConflictException();
        await using(var member = Command("SELECT id FROM public.tenant_members WHERE id=@member AND tenant_id=@tenant AND is_active AND role <> 'owner' FOR UPDATE"))
            if(await member.ExecuteScalarAsync(ct) is null) return false;
        await using(var outlets = Command("SELECT id FROM public.outlets WHERE tenant_id=@tenant AND is_active AND id=ANY(@ids) ORDER BY id FOR SHARE"))
        await using(var reader = await outlets.ExecuteReaderAsync(ct)) {
            var count=0; while(await reader.ReadAsync(ct)) count++;
            if(count!=outletIds.Length) return false;
        }
        await using(var remove = Command("DELETE FROM public.staff_outlet_assignments WHERE tenant_id=@tenant AND member_id=@member"))
            await remove.ExecuteNonQueryAsync(ct);
        await using(var add = Command("INSERT INTO public.staff_outlet_assignments(tenant_id,member_id,outlet_id) SELECT @tenant,@member,id FROM unnest(@ids) AS u(id)"))
            await add.ExecuteNonQueryAsync(ct);
        await using(var audit=Command("""
            INSERT INTO public.tenant_role_audit(tenant_id,actor_id,action,target,details)
            VALUES(@tenant,@actor,'employee.outlets_updated',@member::text,jsonb_build_object('outletCount',cardinality(@ids)))
            """))
            await audit.ExecuteNonQueryAsync(ct);
        await tx.CommitAsync(ct);
        return true;
    }
}
