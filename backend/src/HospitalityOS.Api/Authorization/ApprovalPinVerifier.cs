using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.AspNetCore.Identity;
using Npgsql;
using static HospitalityOS.Api.Authorization.StaffPinHandler;
namespace HospitalityOS.Api.Authorization;

/// <summary>
/// Verifies a manager's staff PIN for one-off approvals. It follows the same rules as sign-in: only a set (not temporary) PIN
/// counts, and it never signs anyone in. Wrong tries lock approvals only, never the manager's own sign-in: five for 15 minutes,
/// then every fifth for an hour. They never stop approvals for good, or anyone at a till could switch a manager's off.
/// </summary>
public sealed class ApprovalPinVerifier(IDbConnectionFactory db) : IApprovalPinVerifier
{
    private readonly PasswordHasher<string> hasher=new();

    public async Task<Guid?> VerifyAsync(Guid tenant,string employeeId,string pin,CancellationToken ct)
    {
        if(string.IsNullOrWhiteSpace(employeeId) || employeeId.Length>64 || pin is not { Length: PinPolicy.Long } || !pin.All(char.IsAsciiDigit)) return null;
        await using var c=await db.OpenConnectionAsync(ct);
        await using var tx=await c.BeginTransactionAsync(ct);
        await using var cmd=new NpgsqlCommand($"""
            SELECT m.user_id,p.pin_hash,p.member_id FROM hospitality_private.staff_pin p
            {Active} AND p.tenant_id=@tenant AND (p.employee_id=@id OR p.mobile=@mobile) AND NOT p.temporary
            AND (p.approval_locked_until IS NULL OR p.approval_locked_until<=now()) FOR UPDATE OF p
            """,c,tx);
        cmd.Parameters.AddWithValue("tenant",tenant);
        cmd.Parameters.AddWithValue("id",employeeId.Trim().ToUpperInvariant());
        cmd.Parameters.AddWithValue("mobile",DiningCustomerRules.NormalizePhone(employeeId)??"");
        Guid user,member;string hash;
        await using(var r=await cmd.ExecuteReaderAsync(ct)){
            if(!await r.ReadAsync(ct)) return null;
            user=r.GetGuid(0);hash=r.GetString(1);member=r.GetGuid(2);
        }
        cmd.Parameters.AddWithValue("member",member);
        if(hasher.VerifyHashedPassword("",hash,pin)==PasswordVerificationResult.Failed){
            cmd.CommandText="""
                UPDATE hospitality_private.staff_pin SET approval_failures=approval_failures+1,
                approval_locked_until=CASE WHEN approval_failures=4 THEN now()+interval '15 minutes'
                    WHEN approval_failures%5=4 THEN now()+interval '1 hour' END WHERE member_id=@member
                RETURNING approval_locked_until IS NOT NULL
                """;
            var locked=await cmd.ExecuteScalarAsync(ct) is true;
            await SignInLog.AddAsync(c,tx,member,"approval_wrong","approval","",null,ct);
            if(locked)await SignInLog.AddAsync(c,tx,member,"approval_locked","approval","",null,ct);
            await tx.CommitAsync(ct);
            return null;
        }
        cmd.CommandText="UPDATE hospitality_private.staff_pin SET approval_failures=0,approval_locked_until=NULL WHERE member_id=@member";
        await cmd.ExecuteNonQueryAsync(ct);
        await tx.CommitAsync(ct);
        return user;
    }
}
