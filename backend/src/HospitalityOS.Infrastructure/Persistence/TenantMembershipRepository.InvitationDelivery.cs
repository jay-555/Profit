using HospitalityOS.Application.Employees;
using HospitalityOS.Domain.Constants;
using Npgsql;
using NpgsqlTypes;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed partial class TenantMembershipRepository:IEmployeeInvitationDeliveryRepository
{
    public async Task<InvitationDeliveryClaim> ClaimAsync(Guid tenant,Guid actor,Guid id,long version,CancellationToken ct)
    {
        await using var db=new NpgsqlConnection(_connectionString);await db.OpenAsync(ct);
        await using var tx=await db.BeginTransactionAsync(ct);
        var current=await LockInvitationActor(db,tx,tenant,actor,ct);
        NpgsqlCommand Cmd(string sql){var c=new NpgsqlCommand(sql,db,tx);c.Parameters.AddWithValue("tenant",tenant);c.Parameters.AddWithValue("id",id);c.Parameters.AddWithValue("version",version);c.Parameters.AddWithValue("actor",actor);return c;}
        string email;Guid roleId;long revision;
        await using(var cmd=Cmd("""
            SELECT email,role_id,role_revision FROM hospitality_private.staff_invitations
            WHERE tenant_id=@tenant AND id=@id AND version=@version AND invited_by=@actor
              AND state='pending' AND delivery_state='pending' AND expires_at>now() FOR UPDATE
            """))
        await using(var reader=await cmd.ExecuteReaderAsync(ct))
        {
            if(!await reader.ReadAsync(ct)||reader.IsDBNull(1))throw new EmployeeInvitationException(409,"Invitation cannot be sent. Refresh or reconcile its state.");
            email=reader.GetString(0);roleId=reader.GetGuid(1);revision=reader.GetInt64(2);
        }
        var role=await GetRoleAsync(db,tx,tenant,roleId,ct);
        if(role.Key==AppRoles.Owner||role.Revision!=revision||role.PermissionKeys.Except(current.Permissions).Any())
            throw new EmployeeInvitationException(409,"Role access changed. Review the invitation.");
        await using(var cmd=Cmd("""
            SELECT EXISTS(SELECT 1 FROM hospitality_private.staff_invitation_outlets a
            JOIN public.outlets o ON o.id=a.outlet_id AND o.tenant_id=a.tenant_id
            WHERE a.tenant_id=@tenant AND a.invitation_id=@id AND (NOT o.is_active OR @notowner))
            """))
        {
            cmd.Parameters.AddWithValue("notowner",current.Role!=AppRoles.Owner);
            if(await cmd.ExecuteScalarAsync(ct) is true)throw new EmployeeInvitationException(409,"Outlet access changed.");
        }
        Guid? existing=null;
        await using(var cmd=Cmd("SELECT id FROM hospitality_private.login_user WHERE lower(email)=@email LIMIT 2"))
        {
            cmd.Parameters.AddWithValue("email",email);
            await using var reader=await cmd.ExecuteReaderAsync(ct);
            if(await reader.ReadAsync(ct))existing=reader.GetGuid(0);
            if(await reader.ReadAsync(ct))throw new EmployeeInvitationException(409,"Identity requires reconciliation.");
        }
        if(existing is Guid user)
        {
            await using var cmd=Cmd("SELECT EXISTS(SELECT 1 FROM public.tenant_members WHERE tenant_id=@tenant AND user_id=@user)");
            cmd.Parameters.AddWithValue("user",user);
            if(await cmd.ExecuteScalarAsync(ct) is true)throw new EmployeeInvitationException(409,"Employee already has a restaurant membership.");
        }
        await using(var cmd=Cmd("""
            UPDATE hospitality_private.staff_invitations SET state='provisioning',delivery_state='sending',version=version+1,updated_at=now()
            WHERE tenant_id=@tenant AND id=@id AND version=@version
            """))
            if(await cmd.ExecuteNonQueryAsync(ct)!=1)throw new EmployeeInvitationException(409,"Invitation changed.");
        await AuditAsync(db,tx,tenant,actor,"employee.invitation_delivery_claimed",id,new {version=version+1},ct);
        await tx.CommitAsync(ct);
        return new(id,email,version+1,existing);
    }

    public async Task<EmployeeInvitation> CompleteAsync(Guid tenant,Guid id,long claimedVersion,InvitationDeliveryResult outcome,CancellationToken ct)
    {
        await using var db=new NpgsqlConnection(_connectionString);await db.OpenAsync(ct);
        await using var tx=await db.BeginTransactionAsync(ct);
        // Completion records a provider outcome only; it never creates or activates membership.
        await LockTenantAsync(db,tx,tenant,ct);
        bool sent=outcome.Outcome==InvitationDeliveryOutcome.Sent && outcome.UserId.HasValue;
        if(sent)
        {
            await using var verify=new NpgsqlCommand("""
                SELECT EXISTS(SELECT 1 FROM hospitality_private.login_user u JOIN hospitality_private.staff_invitations i
                    ON lower(u.email)=i.email WHERE u.id=@user AND i.tenant_id=@tenant AND i.id=@id)
                """,db,tx);
            verify.Parameters.AddWithValue("user",outcome.UserId!.Value);verify.Parameters.AddWithValue("tenant",tenant);verify.Parameters.AddWithValue("id",id);
            sent=await verify.ExecuteScalarAsync(ct) is true;
        }
        var delivery=sent?"sent":outcome.Outcome==InvitationDeliveryOutcome.Rejected?"failed":"uncertain";
        EmployeeInvitation result;Guid actor;
        await using(var cmd=new NpgsqlCommand($"""
            UPDATE hospitality_private.staff_invitations
            SET state=@state,delivery_state=@delivery,resolved_user_id=@user,version=version+1,updated_at=now()
            WHERE tenant_id=@tenant AND id=@id AND version=@version AND state='provisioning' AND delivery_state='sending'
            RETURNING {InvitationColumns},invited_by
            """,db,tx))
        {
            cmd.Parameters.AddWithValue("tenant",tenant);cmd.Parameters.AddWithValue("id",id);cmd.Parameters.AddWithValue("version",claimedVersion);
            cmd.Parameters.AddWithValue("state",sent?"invited":"provisioning");cmd.Parameters.AddWithValue("delivery",delivery);
            cmd.Parameters.AddWithValue("user",NpgsqlDbType.Uuid,sent?(object)outcome.UserId!.Value:DBNull.Value);
            await using var reader=await cmd.ExecuteReaderAsync(ct);
            if(!await reader.ReadAsync(ct))throw new EmployeeInvitationException(409,"Delivery outcome requires reconciliation.");
            result=ReadInvitation(reader);actor=reader.GetGuid(8);
        }
        await AuditAsync(db,tx,tenant,actor,"employee.invitation_delivery_recorded",id,new {delivery},ct);
        await tx.CommitAsync(ct);return result;
    }
}
