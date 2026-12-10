using HospitalityOS.Application.Employees;
using HospitalityOS.Domain.Constants;
using Npgsql;
using NpgsqlTypes;

namespace HospitalityOS.Infrastructure.Persistence;
public sealed partial class TenantMembershipRepository:IEmployeeDetailsRepository
{
    private async Task<EmployeeDetails> DetailsAsync(Guid tenant,Guid actor,Guid member,UpdateEmployeeDetails? input,CancellationToken ct)
    {
        await using var db=new NpgsqlConnection(_connectionString);await db.OpenAsync(ct);
        await using var tx=await db.BeginTransactionAsync(ct);
        var current=await LockInvitationActor(db,tx,tenant,actor,ct);
        if(current.Role!=AppRoles.Owner)throw new EmployeeInvitationException(403,"Only an owner can manage employee details.");
        NpgsqlCommand Cmd(string sql){var c=new NpgsqlCommand(sql,db,tx);c.Parameters.AddWithValue("tenant",tenant);c.Parameters.AddWithValue("member",member);return c;}
        await using(var cmd=Cmd("SELECT id FROM public.tenant_members WHERE tenant_id=@tenant AND id=@member AND role<>'owner' FOR UPDATE"))
            if(await cmd.ExecuteScalarAsync(ct) is null)throw new EmployeeInvitationException(404,"Employee unavailable.");
        EmployeeDetails result=new(null,null,null);
        await using(var cmd=Cmd("SELECT full_name,mobile_number,updated_at FROM hospitality_private.staff_member_details WHERE tenant_id=@tenant AND member_id=@member"))
        await using(var reader=await cmd.ExecuteReaderAsync(ct))
            if(await reader.ReadAsync(ct))result=new(reader.IsDBNull(0)?null:reader.GetString(0),reader.IsDBNull(1)?null:reader.GetString(1),reader.GetDateTime(2));
        if(input is not null)
        {
            input=input.Normalize();
            if(input.ExpectedUpdatedAt!=result.UpdatedAt)throw new EmployeeInvitationException(409,"Employee details changed. Refresh before editing.");
            await using(var cmd=Cmd("""
                INSERT INTO hospitality_private.staff_member_details(tenant_id,member_id,full_name,mobile_number)
                VALUES(@tenant,@member,@name,@mobile)
                ON CONFLICT(tenant_id,member_id) DO UPDATE SET full_name=excluded.full_name,mobile_number=excluded.mobile_number,updated_at=clock_timestamp()
                RETURNING updated_at
                """))
            {
                cmd.Parameters.AddWithValue("name",NpgsqlDbType.Text,(object?)input.FullName??DBNull.Value);
                cmd.Parameters.AddWithValue("mobile",NpgsqlDbType.Text,(object?)input.MobileNumber??DBNull.Value);
                result=new(input.FullName,input.MobileNumber,(DateTime)(await cmd.ExecuteScalarAsync(ct))!);
            }
            await AuditAsync(db,tx,tenant,actor,"employee.details_updated",member,new {changed=true},ct);
        }
        await tx.CommitAsync(ct);return result;
    }
    public Task<EmployeeDetails> GetDetailsAsync(Guid tenant,Guid actor,Guid member,CancellationToken ct)=>DetailsAsync(tenant,actor,member,null,ct);
    public Task<EmployeeDetails> UpdateDetailsAsync(Guid tenant,Guid actor,Guid member,UpdateEmployeeDetails input,CancellationToken ct)=>DetailsAsync(tenant,actor,member,input,ct);

    public async Task<IReadOnlyList<EmployeeAuditEvent>> MemberHistoryAsync(Guid tenant,Guid actor,Guid member,CancellationToken ct)
    {
        await using var db=new NpgsqlConnection(_connectionString);await db.OpenAsync(ct);
        await using var tx=await db.BeginTransactionAsync(ct);
        var current=await LockInvitationActor(db,tx,tenant,actor,ct);
        if(current.Role!=AppRoles.Owner)throw new EmployeeInvitationException(403,"Only an owner can view employee history.");
        await using(var check=new NpgsqlCommand("SELECT id FROM public.tenant_members WHERE tenant_id=@tenant AND id=@member AND role<>'owner'",db,tx))
        {
            check.Parameters.AddWithValue("tenant",tenant);check.Parameters.AddWithValue("member",member);
            if(await check.ExecuteScalarAsync(ct) is null)throw new EmployeeInvitationException(404,"Employee unavailable.");
        }
        var rows=new List<EmployeeAuditEvent>();
        await using(var cmd=new NpgsqlCommand("""
            SELECT id,action,created_at FROM public.tenant_role_audit
            WHERE tenant_id=@tenant AND
              ((target=@member AND action IN ('member.added','member.updated','member.permission_updated','employee.details_updated','employee.outlets_updated'))
               OR (action='employee.invitation_accepted' AND details->>'memberId'=@member))
            ORDER BY id DESC LIMIT 100
            """,db,tx))
        {
            cmd.Parameters.AddWithValue("tenant",tenant);cmd.Parameters.AddWithValue("member",member.ToString());
            await using var reader=await cmd.ExecuteReaderAsync(ct);
            while(await reader.ReadAsync(ct))rows.Add(new(reader.GetInt64(0),reader.GetString(1),reader.GetDateTime(2)));
        }
        await tx.CommitAsync(ct);return rows;
    }
}
