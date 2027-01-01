using HospitalityOS.Application.Employees;
using HospitalityOS.Domain.Constants;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed partial class TenantMembershipRepository : IEmployeeInvitationAcceptanceRepository
{
    // Identity comes from the validated JWT subject. The database independently checks
    // the verified Auth email, not the editable profile or user metadata.
    private const string RecipientFilter = """
        i.id=@id AND i.resolved_user_id=@user AND u.id=@user
        AND u.email_confirmed_at IS NOT NULL AND lower(u.email)=i.email
        """;

    public async Task<EmployeeInvitationReview> ReviewAsync(Guid invitationId,Guid userId,CancellationToken ct)
    {
        await using var db=new NpgsqlConnection(_connectionString);await db.OpenAsync(ct);
        await using var cmd=new NpgsqlCommand($"""
            SELECT i.id,t.name,i.role_key,i.state,i.version,i.expires_at,
                NOT u.has_password
            FROM hospitality_private.staff_invitations i
            JOIN hospitality_private.login_user u ON u.id=i.resolved_user_id
            JOIN public.tenants t ON t.id=i.tenant_id AND t.is_active
            WHERE {RecipientFilter} AND
              ((i.state='invited' AND i.delivery_state='sent' AND i.expires_at>now()) OR i.state='accepted')
            """,db);
        cmd.Parameters.AddWithValue("id",invitationId);cmd.Parameters.AddWithValue("user",userId);
        await using var reader=await cmd.ExecuteReaderAsync(ct);
        if(!await reader.ReadAsync(ct))throw new EmployeeInvitationException(404,"Invitation is unavailable. Sign in with the invited account or contact your restaurant.");
        return new(reader.GetGuid(0),reader.GetString(1),reader.GetString(2),reader.GetString(3),reader.GetInt64(4),reader.GetDateTime(5),reader.GetBoolean(6));
    }

    public async Task<EmployeeInvitationAccepted> AcceptAsync(Guid invitationId,Guid userId,long version,CancellationToken ct)
    {
        if(version<0)throw new EmployeeInvitationException(400,"Invalid invitation version.");
        await using var db=new NpgsqlConnection(_connectionString);await db.OpenAsync(ct);
        await using var tx=await db.BeginTransactionAsync(ct);
        NpgsqlCommand Cmd(string sql)
        {
            var cmd=new NpgsqlCommand(sql,db,tx);
            cmd.Parameters.AddWithValue("id",invitationId);cmd.Parameters.AddWithValue("user",userId);
            return cmd;
        }
        Guid tenant;
        await using(var cmd=Cmd($"""
            SELECT i.tenant_id FROM hospitality_private.staff_invitations i
            JOIN hospitality_private.login_user u ON u.id=i.resolved_user_id WHERE {RecipientFilter}
            """))
        {
            if(await cmd.ExecuteScalarAsync(ct) is not Guid found)
                throw new EmployeeInvitationException(404,"Invitation is unavailable.");
            tenant=found;
        }
        // Follow the established tenant-first lock order before locking the invitation.
        await LockTenantAsync(db,tx,tenant,ct);
        Guid inviter;Guid? roleId;long revision;string roleKey,state;long currentVersion;bool usable,passwordRequired;
        await using(var cmd=Cmd($"""
            SELECT i.invited_by,i.role_id,i.role_revision,i.role_key,i.state,i.version,
                i.delivery_state='sent' AND i.expires_at>clock_timestamp(),
                NOT u.has_password
            FROM hospitality_private.staff_invitations i JOIN hospitality_private.login_user u ON u.id=i.resolved_user_id
            WHERE {RecipientFilter} AND i.tenant_id=@tenant FOR UPDATE OF i
            """))
        {
            cmd.Parameters.AddWithValue("tenant",tenant);
            await using var reader=await cmd.ExecuteReaderAsync(ct);
            if(!await reader.ReadAsync(ct))throw new EmployeeInvitationException(404,"Invitation is unavailable.");
            inviter=reader.GetGuid(0);roleId=reader.IsDBNull(1)?null:reader.GetGuid(1);revision=reader.GetInt64(2);
            roleKey=reader.GetString(3);state=reader.GetString(4);currentVersion=reader.GetInt64(5);
            usable=reader.GetBoolean(6);passwordRequired=reader.GetBoolean(7);
        }
        if(state=="accepted")
        {
            await using var cmd=Cmd("SELECT id FROM public.tenant_members WHERE tenant_id=@tenant AND user_id=@user AND is_active");
            cmd.Parameters.AddWithValue("tenant",tenant);
            if(await cmd.ExecuteScalarAsync(ct) is not Guid member)
                throw new EmployeeInvitationException(409,"Membership is no longer active.");
            await tx.CommitAsync(ct);return new(tenant,member);
        }
        if(state!="invited"||!usable||currentVersion!=version||roleId is null)
            throw new EmployeeInvitationException(409,"Invitation expired or changed. Ask your administrator to review it.");
        if(passwordRequired)throw new EmployeeInvitationException(409,"Set up your account password before accepting.");
        var actor=await LockInvitationActor(db,tx,tenant,inviter,ct);
        var role=await GetRoleAsync(db,tx,tenant,roleId.Value,ct);
        if(role.Key!=roleKey||role.Key==AppRoles.Owner||role.Revision!=revision||role.PermissionKeys.Except(actor.Permissions).Any())
            throw new EmployeeInvitationException(409,"Role access changed. Ask your administrator to review the invitation.");
        var outlets=new List<Guid>();
        await using(var cmd=Cmd("""
            SELECT o.id,o.is_active FROM hospitality_private.staff_invitation_outlets a
            JOIN public.outlets o ON o.id=a.outlet_id AND o.tenant_id=a.tenant_id
            WHERE a.tenant_id=@tenant AND a.invitation_id=@id ORDER BY o.id FOR SHARE OF o
            """))
        {
            cmd.Parameters.AddWithValue("tenant",tenant);
            await using var reader=await cmd.ExecuteReaderAsync(ct);
            while(await reader.ReadAsync(ct))
            {
                if(!reader.GetBoolean(1)||actor.Role!=AppRoles.Owner)
                    throw new EmployeeInvitationException(409,"Outlet access changed. Ask your administrator to review the invitation.");
                outlets.Add(reader.GetGuid(0));
            }
        }
        Guid memberId;
        await using(var cmd=Cmd("""
            INSERT INTO public.tenant_members(tenant_id,user_id,role,is_active)
            VALUES(@tenant,@user,@role,true) ON CONFLICT(tenant_id,user_id) DO NOTHING RETURNING id
            """))
        {
            cmd.Parameters.AddWithValue("tenant",tenant);cmd.Parameters.AddWithValue("role",roleKey);
            if(await cmd.ExecuteScalarAsync(ct) is not Guid member)
                throw new EmployeeInvitationException(409,"A restaurant membership already exists. Contact your administrator.");
            memberId=member;
        }
        await using(var cmd=Cmd("""
            INSERT INTO public.staff_outlet_assignments(tenant_id,member_id,outlet_id)
            SELECT @tenant,@member,id FROM unnest(@outlets) AS x(id);
            INSERT INTO hospitality_private.staff_member_details(tenant_id,member_id,full_name,mobile_number)
            SELECT @tenant,@member,full_name,mobile_number FROM hospitality_private.staff_invitations WHERE id=@id AND tenant_id=@tenant;
            """))
        {
            cmd.Parameters.AddWithValue("tenant",tenant);cmd.Parameters.AddWithValue("member",memberId);
            cmd.Parameters.AddWithValue("outlets",outlets.ToArray());await cmd.ExecuteNonQueryAsync(ct);
        }
        await using(var cmd=Cmd("""
            UPDATE hospitality_private.staff_invitations SET state='accepted',accepted_at=clock_timestamp(),
                updated_at=clock_timestamp(),secret_digest=NULL,version=version+1
            WHERE id=@id AND tenant_id=@tenant AND state='invited' AND version=@version AND expires_at>clock_timestamp()
            """))
        {
            cmd.Parameters.AddWithValue("tenant",tenant);cmd.Parameters.AddWithValue("version",version);
            if(await cmd.ExecuteNonQueryAsync(ct)!=1)throw new EmployeeInvitationException(409,"Invitation expired or changed.");
        }
        await AuditAsync(db,tx,tenant,userId,"employee.invitation_accepted",invitationId,new {memberId,outletCount=outlets.Count},ct);
        await tx.CommitAsync(ct);return new(tenant,memberId);
    }
}
