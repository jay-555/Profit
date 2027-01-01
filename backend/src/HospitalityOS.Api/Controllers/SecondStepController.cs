using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Audit;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Npgsql;

namespace HospitalityOS.Api.Controllers;

/// <summary>Whether this email account asks for an authenticator code before changes to staff access.</summary>
[ApiController, Route("api/second-step"), ResponseCache(NoStore=true,Location=ResponseCacheLocation.None)]
[Authorize(AuthenticationSchemes=JwtBearerDefaults.AuthenticationScheme)]
public sealed class SecondStepController(IDbConnectionFactory db, ICurrentUserService actor, IAuditLogRepository audit) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> Get(CancellationToken ct)
    {
        if(actor.UserId is not Guid uid || User.HasClaim(x=>x.Type=="pin_session"))return Forbid();
        return Ok(new {enabled=await RequiresSecondStepAttribute.IsOnAsync(db,uid,ct)});
    }

    public sealed class Change { public bool Enabled {get;set;} }

    [HttpPut]
    public async Task<IActionResult> Set(Change input,CancellationToken ct)
    {
        if(actor.UserId is not Guid uid || User.HasClaim(x=>x.Type=="pin_session"))return Forbid();
        // Turning it on proves the authenticator works; turning it off proves the person still holds it.
        if(User.FindFirst("aal")?.Value!="aal2")
            return Problem(statusCode:403,detail:"Enter the code from your authenticator app first.");
        await using var c=await db.OpenConnectionAsync(ct);
        await using var tx=await c.BeginTransactionAsync(ct);
        await using var cmd=new NpgsqlCommand(input.Enabled
            ?"INSERT INTO hospitality_private.second_step(user_id) VALUES(@user) ON CONFLICT (user_id) DO NOTHING"
            :"DELETE FROM hospitality_private.second_step WHERE user_id=@user",c,tx);
        cmd.Parameters.AddWithValue("user",uid);
        var kind=input.Enabled?"second_step_on":"second_step_off";
        var device=StaffPinController.DeviceLabel(Request.Headers.UserAgent.ToString());
        var changed=await cmd.ExecuteNonQueryAsync(ct)>0;
        if(changed)
        {
            cmd.CommandText="""
                INSERT INTO hospitality_private.sign_in_event(tenant_id,member_id,kind,method,device)
                SELECT m.tenant_id,m.id,@kind,'account',@device FROM public.tenant_members m
                WHERE m.user_id=@user AND m.is_active
                """;
            cmd.Parameters.AddWithValue("kind",kind);
            cmd.Parameters.AddWithValue("device",device);
            await cmd.ExecuteNonQueryAsync(ct);
        }
        await tx.CommitAsync(ct);
        if(changed)await audit.RecordSuperAdminSignInAsync(uid,kind,"account",device,ct:ct);
        return Ok(new {enabled=input.Enabled});
    }
}
