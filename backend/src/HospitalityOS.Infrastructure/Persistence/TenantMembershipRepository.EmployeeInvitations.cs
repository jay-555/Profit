using HospitalityOS.Application.Employees;
using HospitalityOS.Domain.Constants;
using Npgsql;
using NpgsqlTypes;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed partial class TenantMembershipRepository : IEmployeeInvitationRepository
{
    private const string InvitationColumns = "id,email,full_name,role_key,state,delivery_state,version,expires_at";
    private static EmployeeInvitation ReadInvitation(NpgsqlDataReader r) =>
        new(r.GetGuid(0),r.GetString(1),r.IsDBNull(2)?null:r.GetString(2),r.GetString(3),r.GetString(4),r.GetString(5),r.GetInt64(6),r.GetDateTime(7));

    private static async Task<(Guid MemberId,string Role,string[] Permissions)> LockInvitationActor(
        NpgsqlConnection db,NpgsqlTransaction tx,Guid tenant,Guid actor,CancellationToken ct)
    {
        try { await LockTenantAsync(db,tx,tenant,ct); }
        catch (HospitalityOS.Application.Abstractions.Tenancy.MembershipMutationConflictException)
        { throw new EmployeeInvitationException(403,"Tenant access changed."); }
        var current=await ReadActorAsync(db,tx,tenant,actor,ct);
        if(current is not { } a || !a.Permissions.Contains(Permissions.MembersManage))
            throw new EmployeeInvitationException(403,"Managing members is required.");
        return a;
    }

    public async Task<EmployeeInvitation> CreateAsync(Guid tenantId,Guid actorId,InvitationIntent intent,CancellationToken ct)
    {
        await using var db=new NpgsqlConnection(_connectionString);
        await db.OpenAsync(ct);
        await using var tx=await db.BeginTransactionAsync(ct);
        var actor=await LockInvitationActor(db,tx,tenantId,actorId,ct);
        if(intent.OutletIds.Length>0 && actor.Role!=AppRoles.Owner)
            throw new EmployeeInvitationException(403,"Only an owner can assign outlets.");
        NpgsqlCommand Cmd(string sql)
        {
            var cmd=new NpgsqlCommand(sql,db,tx);
            cmd.Parameters.AddWithValue("tenant",tenantId);
            cmd.Parameters.AddWithValue("actor",actorId);
            cmd.Parameters.AddWithValue("operation",intent.OperationId);
            cmd.Parameters.AddWithValue("email",intent.Email);
            cmd.Parameters.AddWithValue("role",intent.RoleId);
            cmd.Parameters.AddWithValue("outlets",intent.OutletIds);
            return cmd;
        }
        string roleKey; long revision;
        await using(var cmd=Cmd("SELECT role_key,revision,permission_keys FROM public.tenant_roles WHERE tenant_id=@tenant AND id=@role FOR SHARE"))
        await using(var reader=await cmd.ExecuteReaderAsync(ct))
        {
            if(!await reader.ReadAsync(ct)) throw new EmployeeInvitationException(400,"Invalid role.");
            roleKey=reader.GetString(0);revision=reader.GetInt64(1);
            if(roleKey==AppRoles.Owner || reader.GetFieldValue<string[]>(2).Except(actor.Permissions).Any())
                throw new EmployeeInvitationException(403,"Role cannot be delegated.");
        }
        EmployeeInvitation? replay=null;
        await using(var cmd=Cmd($"SELECT {InvitationColumns},request_fingerprint,invited_by FROM hospitality_private.staff_invitations WHERE tenant_id=@tenant AND operation_id=@operation"))
        await using(var reader=await cmd.ExecuteReaderAsync(ct))
        {
            if(await reader.ReadAsync(ct))
            {
                if(reader.GetGuid(9)!=actorId || !reader.GetFieldValue<byte[]>(8).SequenceEqual(intent.Fingerprint))
                    throw new EmployeeInvitationException(409,"Operation ID already used.");
                replay=ReadInvitation(reader);
            }
        }
        if(replay is not null){await tx.CommitAsync(ct);return replay;}
        await using(var cmd=Cmd("SELECT id FROM public.outlets WHERE tenant_id=@tenant AND is_active AND id=ANY(@outlets) ORDER BY id FOR SHARE"))
        await using(var reader=await cmd.ExecuteReaderAsync(ct))
        {
            int count=0;while(await reader.ReadAsync(ct))count++;
            if(count!=intent.OutletIds.Length)throw new EmployeeInvitationException(400,"Invalid outlet selection.");
        }
        await using(var cmd=Cmd("""
            SELECT EXISTS(SELECT 1 FROM public.tenant_members m JOIN public.profiles p ON p.id=m.user_id
            WHERE m.tenant_id=@tenant AND lower(p.email)=@email)
            """))
            if(await cmd.ExecuteScalarAsync(ct) is true)throw new EmployeeInvitationException(409,"Employee already has a restaurant membership.");
        await using(var cmd=Cmd("""
            SELECT EXISTS(SELECT 1 FROM hospitality_private.staff_invitations
            WHERE tenant_id=@tenant AND email=@email AND state IN ('pending','provisioning','invited'))
            """))
            if(await cmd.ExecuteScalarAsync(ct) is true)throw new EmployeeInvitationException(409,"An open invitation already exists.");
        // Tenant lock serializes creation and bounds abuse; delivery remains disabled.
        await using(var cmd=Cmd("""
            SELECT count(*) FROM hospitality_private.staff_invitations
            WHERE tenant_id=@tenant AND created_at>now()-interval '1 hour'
            """))
            if((long)(await cmd.ExecuteScalarAsync(ct))!>=50)throw new EmployeeInvitationException(429,"Invitation limit reached. Try again later.");
        EmployeeInvitation result;
        await using(var cmd=Cmd($"""
            INSERT INTO hospitality_private.staff_invitations
                (tenant_id,email,full_name,mobile_number,role_key,role_id,role_revision,invited_by,operation_id,request_fingerprint,expires_at)
            VALUES(@tenant,@email,@name,@mobile,@key,@role,@revision,@actor,@operation,@fingerprint,now()+interval '48 hours')
            RETURNING {InvitationColumns}
            """))
        {
            cmd.Parameters.AddWithValue("name",NpgsqlDbType.Text,(object?)intent.FullName??DBNull.Value);
            cmd.Parameters.AddWithValue("mobile",NpgsqlDbType.Text,(object?)intent.MobileNumber??DBNull.Value);
            cmd.Parameters.AddWithValue("key",roleKey);cmd.Parameters.AddWithValue("revision",revision);
            cmd.Parameters.AddWithValue("fingerprint",intent.Fingerprint);
            await using var reader=await cmd.ExecuteReaderAsync(ct);
            if(!await reader.ReadAsync(ct))throw new InvalidOperationException("Invitation insert failed.");
            result=ReadInvitation(reader);
        }
        await using(var cmd=Cmd("""
            INSERT INTO hospitality_private.staff_invitation_outlets(tenant_id,invitation_id,outlet_id)
            SELECT @tenant,@invitation,id FROM unnest(@outlets) AS x(id)
            """))
        {
            cmd.Parameters.AddWithValue("invitation",result.Id);
            await cmd.ExecuteNonQueryAsync(ct);
        }
        await AuditAsync(db,tx,tenantId,actorId,"employee.invitation_created",result.Id,new { roleId=intent.RoleId, outletCount=intent.OutletIds.Length },ct);
        await tx.CommitAsync(ct);
        return result;
    }

    public async Task<IReadOnlyList<EmployeeInvitation>> ListAsync(Guid tenantId,Guid actorId,int offset,int limit,CancellationToken ct)
    {
        await using var db=new NpgsqlConnection(_connectionString);await db.OpenAsync(ct);
        await using var tx=await db.BeginTransactionAsync(ct);
        await LockInvitationActor(db,tx,tenantId,actorId,ct);
        var results=new List<EmployeeInvitation>();
        await using(var cmd=new NpgsqlCommand($"SELECT {InvitationColumns} FROM hospitality_private.staff_invitations WHERE tenant_id=@tenant ORDER BY created_at DESC,id LIMIT @limit OFFSET @offset",db,tx))
        {
            cmd.Parameters.AddWithValue("tenant",tenantId);cmd.Parameters.AddWithValue("limit",limit);cmd.Parameters.AddWithValue("offset",offset);
            await using var reader=await cmd.ExecuteReaderAsync(ct);
            while(await reader.ReadAsync(ct))results.Add(ReadInvitation(reader));
        }
        await tx.CommitAsync(ct);
        return results;
    }
}
