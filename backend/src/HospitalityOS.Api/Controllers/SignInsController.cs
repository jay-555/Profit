using System.ComponentModel.DataAnnotations;
using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Audit;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Npgsql;

namespace HospitalityOS.Api.Controllers;

[ApiController, Route("api/sign-ins"), ResponseCache(NoStore=true,Location=ResponseCacheLocation.None)]
public sealed class SignInsController(IDbConnectionFactory db, ITenantContext tenant, ICurrentUserService actor,
    SignOutCutoff cutoff, IAuditLogRepository audit) : ControllerBase
{
    private string Device => StaffPinController.DeviceLabel(Request.Headers.UserAgent.ToString());

    /// <summary>The restaurant's recent sign-ins, wrong tries, lockouts and changes to how people sign in.</summary>
    [HttpGet,Authorize(Policy=PolicyNames.RequireTenant),RequirePermission(Permissions.MembersManage)]
    public async Task<IActionResult> History([FromQuery] Guid? memberId,CancellationToken ct)
    {
        if(tenant.TenantId is not Guid tid)return Forbid();
        await using var c=await db.OpenConnectionAsync(ct);
        await using var cmd=new NpgsqlCommand($"""
            WITH history AS (
                SELECT e.at,e.member_id,e.kind,e.method,e.device,e.outlet_id,NULL::uuid AS actor_id
                FROM hospitality_private.sign_in_event e WHERE e.tenant_id=@t
                UNION ALL
                -- PIN and device changes are already recorded in the restaurant's audit list.
                SELECT a.created_at,m.id,substr(a.action,8),'change',COALESCE(a.details->>'device',''),NULL,a.actor_id
                FROM public.tenant_role_audit a JOIN public.tenant_members m ON m.tenant_id=a.tenant_id AND m.id::text=a.target
                WHERE a.tenant_id=@t AND a.action IN ('member.pin_registered','member.pin_reset','member.pin_changed',
                    'member.device_removed','member.device_code_issued','member.code_changed','member.signed_out','member.pin_unlocked','member.mobile_changed')
            )
            SELECT h.at,h.member_id,COALESCE(NULLIF(pr.full_name,''),p.employee_id,pr.email),h.kind,h.method,h.device,o.name,
                COALESCE(NULLIF(by_profile.full_name,''),by_profile.email)
            FROM history h
            JOIN public.tenant_members m ON m.id=h.member_id
            LEFT JOIN public.profiles pr ON pr.id=m.user_id
            LEFT JOIN hospitality_private.staff_pin p ON p.member_id=m.id
            LEFT JOIN public.outlets o ON o.id=h.outlet_id AND o.tenant_id=@t
            LEFT JOIN public.profiles by_profile ON by_profile.id=h.actor_id AND h.actor_id<>m.user_id
            WHERE h.at>=now()-interval '{SignInLog.KeepDays} days' AND (@member IS NULL OR h.member_id=@member)
            ORDER BY h.at DESC LIMIT 200
            """,c);
        cmd.Parameters.AddWithValue("t",tid);
        cmd.Parameters.AddWithValue("member",NpgsqlTypes.NpgsqlDbType.Uuid,(object?)memberId??DBNull.Value);
        await using var r=await cmd.ExecuteReaderAsync(ct);
        var rows=new List<object>();
        string? Text(int i)=>r.IsDBNull(i)?null:r.GetString(i);
        while(await r.ReadAsync(ct))rows.Add(new {at=r.GetDateTime(0),memberId=r.GetGuid(1),name=Text(2),kind=r.GetString(3),
            method=r.GetString(4),device=Text(5),outlet=Text(6),by=Text(7)});
        return Ok(rows);
    }

    /// <summary>
    /// The app calls this after an email and password sign-in, which happens at the sign-in service and is
    /// otherwise invisible here. Listed once per session in each restaurant the person belongs to.
    /// </summary>
    [HttpPost,Authorize(AuthenticationSchemes=JwtBearerDefaults.AuthenticationScheme)]
    public async Task<IActionResult> Record(CancellationToken ct)
    {
        var session=User.FindFirst("session_id")?.Value;
        if(actor.UserId is not Guid uid || User.HasClaim(x=>x.Type=="pin_session") || string.IsNullOrEmpty(session) || session.Length>64)
            return NoContent();
        await using var c=await db.OpenConnectionAsync(ct);
        await using var cmd=new NpgsqlCommand($"""
            DELETE FROM hospitality_private.sign_in_event WHERE at<now()-interval '{SignInLog.KeepDays} days'
                AND tenant_id IN (SELECT tenant_id FROM public.tenant_members WHERE user_id=@user AND is_active);
            INSERT INTO hospitality_private.sign_in_event(tenant_id,member_id,kind,method,device,session_id)
            SELECT m.tenant_id,m.id,'signed_in',@method,@device,@session FROM public.tenant_members m
            WHERE m.user_id=@user AND m.is_active
            ON CONFLICT (tenant_id,session_id) WHERE session_id IS NOT NULL DO NOTHING
            """,c);
        cmd.Parameters.AddWithValue("user",uid);
        cmd.Parameters.AddWithValue("session",session);
        // "account" for a passkey; the sign-in service says which in the token's list of methods.
        var method=User.FindAll("amr").Any(x=>x.Value.Contains("\"passkey\""))?"account":"password";
        cmd.Parameters.AddWithValue("method",method);
        cmd.Parameters.AddWithValue("device",Device);
        await cmd.ExecuteNonQueryAsync(ct);
        await audit.RecordSuperAdminSignInAsync(uid,"signed_in",method,Device,session,ct);
        return NoContent();
    }

    public sealed class FailedSignIn { [Required,EmailAddress,StringLength(320)] public string Email {get;set;}=""; }

    /// <summary>
    /// The app calls this when the sign-in service turns down an email and password. Always 204, so it never says
    /// whether an email has an account.
    /// </summary>
    [HttpPost("failed"),AllowAnonymous,EnableRateLimiting("pin")]
    public async Task<IActionResult> Failed(FailedSignIn input,CancellationToken ct)
    {
        await audit.RecordFailedPasswordAsync(input.Email,Device,ct);
        return NoContent();
    }

    /// <summary>Ends this email account's sessions on every device, including the one asking.</summary>
    [HttpPost("sign-out-everywhere"),Authorize(AuthenticationSchemes=JwtBearerDefaults.AuthenticationScheme)]
    public async Task<IActionResult> SignOutEverywhere(CancellationToken ct)
    {
        if(actor.UserId is not Guid uid || User.HasClaim(x=>x.Type=="pin_session"))return Forbid();
        await using var c=await db.OpenConnectionAsync(ct);
        await using var tx=await c.BeginTransactionAsync(ct);
        await using var cmd=new NpgsqlCommand("""
            INSERT INTO hospitality_private.user_signout(user_id,at) VALUES(@user,now() + interval '1 second')
            ON CONFLICT (user_id) DO UPDATE SET at=excluded.at;
            INSERT INTO hospitality_private.sign_in_event(tenant_id,member_id,kind,method,device)
            SELECT m.tenant_id,m.id,'signed_out_everywhere','account',@device FROM public.tenant_members m
            WHERE m.user_id=@user AND m.is_active
            """,c,tx);
        cmd.Parameters.AddWithValue("user",uid);
        cmd.Parameters.AddWithValue("device",Device);
        await cmd.ExecuteNonQueryAsync(ct);
        await tx.CommitAsync(ct);
        cutoff.Forget(uid);
        await audit.RecordSuperAdminSignInAsync(uid,"signed_out_everywhere","account",Device,ct:ct);
        return NoContent();
    }
}
