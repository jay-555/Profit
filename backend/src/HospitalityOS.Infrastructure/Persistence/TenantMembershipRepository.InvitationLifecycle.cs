using HospitalityOS.Application.Employees;
using HospitalityOS.Domain.Constants;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed partial class TenantMembershipRepository : IEmployeeInvitationLifecycleRepository
{
    public async Task<EmployeeInvitation> ChangeInvitationAsync(Guid tenant,Guid actor,Guid id,long version,string action,CancellationToken ct)
    {
        if(version<0 || action is not ("cancel" or "expire" or "reconcile" or "retry"))
            throw new EmployeeInvitationException(400,"Invalid invitation action.");
        await using var db=new NpgsqlConnection(_connectionString);await db.OpenAsync(ct);
        await using var tx=await db.BeginTransactionAsync(ct);
        var current=await LockInvitationActor(db,tx,tenant,actor,ct);
        NpgsqlCommand Cmd(string sql)
        {
            var c=new NpgsqlCommand(sql,db,tx);c.Parameters.AddWithValue("tenant",tenant);
            c.Parameters.AddWithValue("id",id);c.Parameters.AddWithValue("version",version);return c;
        }
        string state,delivery;Guid inviter;Guid? roleId;long revision;bool expired,stalled;
        await using(var cmd=Cmd("""
            SELECT state,delivery_state,invited_by,role_id,role_revision,
                   expires_at<=clock_timestamp(),updated_at<clock_timestamp()-interval '5 minutes'
            FROM hospitality_private.staff_invitations
            WHERE tenant_id=@tenant AND id=@id AND version=@version FOR UPDATE
            """))
        await using(var reader=await cmd.ExecuteReaderAsync(ct))
        {
            if(!await reader.ReadAsync(ct))throw new EmployeeInvitationException(409,"Invitation changed or is unavailable.");
            state=reader.GetString(0);delivery=reader.GetString(1);inviter=reader.GetGuid(2);
            roleId=reader.IsDBNull(3)?null:reader.GetGuid(3);revision=reader.GetInt64(4);
            expired=reader.GetBoolean(5);stalled=reader.GetBoolean(6);
        }
        if(current.Role!=AppRoles.Owner && inviter!=actor)
            throw new EmployeeInvitationException(403,"Only the inviter or owner can manage this invitation.");
        if(state is "accepted" or "cancelled" or "expired")
            throw new EmployeeInvitationException(409,"This invitation is closed. Create a new invitation if appropriate.");
        string nextState=state,nextDelivery=delivery;
        switch(action)
        {
            case "cancel": nextState="cancelled";break;
            case "expire":
                if(!expired)throw new EmployeeInvitationException(409,"Invitation has not expired.");
                nextState="expired";break;
            case "reconcile":
                // A stalled claim may have reached the provider. Mark uncertain, never infer delivery from Auth existence.
                if(state!="provisioning"||delivery!="sending"||!stalled)
                    throw new EmployeeInvitationException(409,"Only stalled delivery can be marked uncertain.");
                nextDelivery="uncertain";break;
            case "retry":
                // Only a definite pre-send rejection is retryable. Uncertain delivery requires cancellation and review.
                if(state!="provisioning"||delivery!="failed"||expired||inviter!=actor||roleId is null)
                    throw new EmployeeInvitationException(409,"Only the original inviter can retry a definite failed delivery before expiry.");
                var role=await GetRoleAsync(db,tx,tenant,roleId.Value,ct);
                if(role.Key==AppRoles.Owner||role.Revision!=revision||role.PermissionKeys.Except(current.Permissions).Any())
                    throw new EmployeeInvitationException(409,"Role access changed.");
                await using(var check=Cmd("""
                    SELECT EXISTS(SELECT 1 FROM hospitality_private.staff_invitation_outlets a
                      JOIN public.outlets o ON o.id=a.outlet_id AND o.tenant_id=a.tenant_id
                      WHERE a.tenant_id=@tenant AND a.invitation_id=@id AND (NOT o.is_active OR @notowner))
                    """))
                {
                    check.Parameters.AddWithValue("notowner",current.Role!=AppRoles.Owner);
                    if(await check.ExecuteScalarAsync(ct) is true)throw new EmployeeInvitationException(409,"Outlet access changed.");
                }
                nextState="pending";nextDelivery="pending";break;
        }
        EmployeeInvitation result;
        await using(var cmd=Cmd($"""
            UPDATE hospitality_private.staff_invitations SET state=@state,delivery_state=@delivery,
              secret_digest=NULL,version=version+1,updated_at=clock_timestamp()
            WHERE tenant_id=@tenant AND id=@id AND version=@version RETURNING {InvitationColumns}
            """))
        {
            cmd.Parameters.AddWithValue("state",nextState);cmd.Parameters.AddWithValue("delivery",nextDelivery);
            await using var reader=await cmd.ExecuteReaderAsync(ct);
            if(!await reader.ReadAsync(ct))throw new EmployeeInvitationException(409,"Invitation changed.");
            result=ReadInvitation(reader);
        }
        if(nextState is "cancelled" or "expired")
        {
            await using var cmd=Cmd("DELETE FROM hospitality_private.staff_invitation_outlets WHERE tenant_id=@tenant AND invitation_id=@id");
            await cmd.ExecuteNonQueryAsync(ct);
        }
        await AuditAsync(db,tx,tenant,actor,"employee.invitation_"+action,id,new {state=nextState,delivery=nextDelivery,version=result.Version},ct);
        await tx.CommitAsync(ct);return result;
    }

    public async Task<IReadOnlyList<EmployeeAuditEvent>> InvitationHistoryAsync(Guid tenant,Guid actor,Guid id,CancellationToken ct)
    {
        await using var db=new NpgsqlConnection(_connectionString);await db.OpenAsync(ct);
        await using var tx=await db.BeginTransactionAsync(ct);
        var current=await LockInvitationActor(db,tx,tenant,actor,ct);
        await using(var cmd=new NpgsqlCommand("SELECT invited_by FROM hospitality_private.staff_invitations WHERE tenant_id=@tenant AND id=@id",db,tx))
        {
            cmd.Parameters.AddWithValue("tenant",tenant);cmd.Parameters.AddWithValue("id",id);
            if(await cmd.ExecuteScalarAsync(ct) is not Guid inviter || (current.Role!=AppRoles.Owner && inviter!=actor))
                throw new EmployeeInvitationException(404,"Invitation unavailable.");
        }
        var rows=new List<EmployeeAuditEvent>();
        await using(var cmd=new NpgsqlCommand("""
            SELECT id,action,created_at FROM public.tenant_role_audit
            WHERE tenant_id=@tenant AND target=@target AND action LIKE 'employee.invitation_%'
            ORDER BY id DESC LIMIT 100
            """,db,tx))
        {
            cmd.Parameters.AddWithValue("tenant",tenant);cmd.Parameters.AddWithValue("target",id.ToString());
            await using var reader=await cmd.ExecuteReaderAsync(ct);
            while(await reader.ReadAsync(ct))rows.Add(new(reader.GetInt64(0),reader.GetString(1),reader.GetDateTime(2)));
        }
        await tx.CommitAsync(ct);return rows;
    }
}
