using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.AspNetCore.Identity;
using Npgsql;
using static HospitalityOS.Api.Authorization.StaffPinHandler;
namespace HospitalityOS.Api.Authorization;

/// <summary>
/// Verifies a manager's staff PIN for one-off approvals. It follows the same rules as sign-in: only a set (not temporary) PIN
/// counts, five wrong tries lock it for 15 minutes, and it never signs anyone in.
/// </summary>
public sealed class ApprovalPinVerifier(IDbConnectionFactory db) : IApprovalPinVerifier
{
    private readonly PasswordHasher<string> hasher=new();

    public async Task<Guid?> VerifyAsync(Guid tenant,string employeeId,string pin,CancellationToken ct)
    {
        if(string.IsNullOrWhiteSpace(employeeId) || employeeId.Length>64 || pin is not { Length: 6 } || !pin.All(char.IsAsciiDigit)) return null;
        await using var c=await db.OpenConnectionAsync(ct);
        await using var tx=await c.BeginTransactionAsync(ct);
        await using var cmd=new NpgsqlCommand($"""
            SELECT m.user_id,p.pin_hash FROM hospitality_private.staff_pin p
            {Active} AND p.tenant_id=@tenant AND p.employee_id=@id AND NOT p.temporary
            AND (p.locked_until IS NULL OR p.locked_until<=now()) FOR UPDATE OF p
            """,c,tx);
        cmd.Parameters.AddWithValue("tenant",tenant);
        cmd.Parameters.AddWithValue("id",employeeId);
        Guid user;string hash;
        await using(var r=await cmd.ExecuteReaderAsync(ct)){
            if(!await r.ReadAsync(ct)) return null;
            user=r.GetGuid(0);hash=r.GetString(1);
        }
        if(hasher.VerifyHashedPassword("",hash,pin)==PasswordVerificationResult.Failed){
            cmd.CommandText="""
                UPDATE hospitality_private.staff_pin SET failures=CASE WHEN failures>=4 THEN 0 ELSE failures+1 END,
                locked_until=CASE WHEN failures>=4 THEN now()+interval '15 minutes' ELSE NULL END WHERE employee_id=@id
                """;
            await cmd.ExecuteNonQueryAsync(ct);
            await tx.CommitAsync(ct);
            return null;
        }
        cmd.CommandText="UPDATE hospitality_private.staff_pin SET failures=0,locked_until=NULL WHERE employee_id=@id";
        await cmd.ExecuteNonQueryAsync(ct);
        await tx.CommitAsync(ct);
        return user;
    }
}
