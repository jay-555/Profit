using System.ComponentModel.DataAnnotations;
using System.Security.Cryptography;
using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Npgsql;
using static HospitalityOS.Api.Authorization.StaffPinHandler;

namespace HospitalityOS.Api.Controllers;

/// <summary>
/// Shared tills: a computer or tablet set up once for one outlet, where that outlet's staff tap their name and enter
/// their PIN. The till proves itself with a long random token; a person proves themselves with their PIN.
/// </summary>
[ApiController, Route("api/tills"), ResponseCache(NoStore=true,Location=ResponseCacheLocation.None)]
public sealed class TillController(IDbConnectionFactory db, ITenantContext tenant, ICurrentUserService actor,
    IConfiguration configuration, PinHasher hasher) : ControllerBase
{
    public const string TokenHeader="X-Till-Token";

    /// <summary>The off switch. Setting SharedTill:Enabled to false returns staff to employee ID and PIN.</summary>
    public static bool Enabled(IConfiguration configuration)=>configuration.GetValue("SharedTill:Enabled",true);

    public sealed class TillSettings
    {
        [Required,StringLength(60,MinimumLength=1)] public string Name {get;set;}="";
        [Range(1,60)] public int IdleMinutes {get;set;}=5;
    }
    public sealed class NewTill
    {
        public Guid OutletId {get;set;}
        [Required,StringLength(60,MinimumLength=1)] public string Name {get;set;}="";
        [Range(1,60)] public int IdleMinutes {get;set;}=5;
    }

    /// <summary>Owners and admins manage every till; managers those of their own outlets.</summary>
    private const string Mine="""
        (@anyOutlet OR EXISTS (SELECT FROM public.staff_outlet_assignments mine
            WHERE mine.tenant_id=@t AND mine.member_id=@actorMember AND mine.outlet_id=k.outlet_id))
        """;

    [HttpGet,Authorize(Policy=PolicyNames.RequireTenant)]
    public async Task<IActionResult> List(CancellationToken ct)
    {
        if(tenant.TenantId is not Guid tid || actor.UserId is not Guid uid)return Forbid();
        await using var c=await db.OpenConnectionAsync(ct);
        await using var cmd=new NpgsqlCommand("",c);
        if(await StaffPinController.LiveActor(cmd,tid,uid,false,ct) is null)return Forbid();
        cmd.CommandText=$"""
            SELECT k.id,k.name,k.outlet_id,o.name,k.idle_minutes,k.last_used_at FROM hospitality_private.till k
            JOIN public.outlets o ON o.id=k.outlet_id AND o.tenant_id=k.tenant_id
            WHERE k.tenant_id=@t AND {Mine} ORDER BY o.name,k.name
            """;
        await using var r=await cmd.ExecuteReaderAsync(ct);
        var rows=new List<object>();
        while(await r.ReadAsync(ct))rows.Add(new {id=r.GetGuid(0),name=r.GetString(1),outletId=r.GetGuid(2),outletName=r.GetString(3),
            idleMinutes=r.GetInt32(4),lastUsedAt=r.IsDBNull(5)?(DateTime?)null:r.GetDateTime(5)});
        return Ok(rows);
    }

    [HospitalityOS.Api.Authorization.RequiresSecondStep]
    [HttpPost,Authorize(Policy=PolicyNames.RequireTenant)]
    public async Task<IActionResult> Create(NewTill input,CancellationToken ct)
    {
        if(tenant.TenantId is not Guid tid || actor.UserId is not Guid uid)return Forbid();
        if(!Enabled(configuration))return Problem(statusCode:409,detail:"Shared tills are switched off.");
        if(string.IsNullOrWhiteSpace(input.Name))return Problem(statusCode:400,detail:"Name this till.");
        await using var c=await db.OpenConnectionAsync(ct);
        await using var tx=await c.BeginTransactionAsync(ct);
        await using var cmd=new NpgsqlCommand("",c,tx);
        if(await StaffPinController.LiveActor(cmd,tid,uid,true,ct) is null)return Forbid();
        var token="till_"+Secret();
        cmd.Parameters.AddWithValue("outlet",input.OutletId);
        cmd.Parameters.AddWithValue("name",input.Name.Trim());
        cmd.Parameters.AddWithValue("idle",input.IdleMinutes);
        cmd.Parameters.AddWithValue("token",Digest(token));
        cmd.CommandText="""
            INSERT INTO hospitality_private.till(tenant_id,outlet_id,name,token_hash,idle_minutes,created_by)
            SELECT @t,o.id,@name,@token,@idle,@actor FROM public.outlets o
            WHERE o.id=@outlet AND o.tenant_id=@t AND o.is_active AND (@anyOutlet OR EXISTS (
                SELECT FROM public.staff_outlet_assignments mine
                WHERE mine.tenant_id=@t AND mine.member_id=@actorMember AND mine.outlet_id=o.id))
            RETURNING id
            """;
        if(await cmd.ExecuteScalarAsync(ct) is not Guid id)
            return Problem(statusCode:403,detail:"You can only set up tills at your own active outlets.");
        cmd.Parameters.AddWithValue("till",id);
        cmd.CommandText="""
            INSERT INTO public.tenant_role_audit(tenant_id,actor_id,action,target,details)
            VALUES(@t,@actor,'till.created',@till::text,jsonb_build_object('name',@name::text,'outletId',@outlet))
            """;
        await cmd.ExecuteNonQueryAsync(ct);
        await tx.CommitAsync(ct);
        return Ok(new {id,token});
    }

    [HospitalityOS.Api.Authorization.RequiresSecondStep]
    [HttpPut("{id:guid}"),Authorize(Policy=PolicyNames.RequireTenant)]
    public Task<IActionResult> Update(Guid id,TillSettings input,CancellationToken ct)=>Change(id,"till.changed","""
        UPDATE hospitality_private.till k SET name=@name,idle_minutes=@idle WHERE k.id=@till AND k.tenant_id=@t
        """,cmd=>
        {
            cmd.Parameters.AddWithValue("name",input.Name.Trim());
            cmd.Parameters.AddWithValue("idle",input.IdleMinutes);
        },ct);

    /// <summary>Removing a till ends every sign-in made on it at once.</summary>
    [HospitalityOS.Api.Authorization.RequiresSecondStep]
    [HttpDelete("{id:guid}"),Authorize(Policy=PolicyNames.RequireTenant)]
    public Task<IActionResult> Remove(Guid id,CancellationToken ct)=>Change(id,"till.removed","""
        DELETE FROM hospitality_private.till k WHERE k.id=@till AND k.tenant_id=@t
        """,_=>{},ct);

    private async Task<IActionResult> Change(Guid id,string action,string statement,Action<NpgsqlCommand> bind,CancellationToken ct)
    {
        if(tenant.TenantId is not Guid tid || actor.UserId is not Guid uid)return Forbid();
        await using var c=await db.OpenConnectionAsync(ct);
        await using var tx=await c.BeginTransactionAsync(ct);
        await using var cmd=new NpgsqlCommand("",c,tx);
        if(await StaffPinController.LiveActor(cmd,tid,uid,true,ct) is null)return Forbid();
        cmd.Parameters.AddWithValue("till",id);
        cmd.Parameters.AddWithValue("action",action);
        bind(cmd);
        cmd.CommandText=$"""
            WITH changed AS ({statement} AND {Mine} RETURNING k.id,k.name,k.outlet_id)
            INSERT INTO public.tenant_role_audit(tenant_id,actor_id,action,target,details)
            SELECT @t,@actor,@action,id::text,jsonb_build_object('name',name,'outletId',outlet_id) FROM changed
            """;
        if(await cmd.ExecuteNonQueryAsync(ct)==0)return Problem(statusCode:409,detail:"That till is already gone or isn't yours to change.");
        await tx.CommitAsync(ct);
        return NoContent();
    }

    private sealed record Till(Guid Id,Guid Tenant,Guid Outlet,string Name,string OutletName,string Restaurant,int IdleMinutes);

    private async Task<Till?> Current(NpgsqlConnection c,NpgsqlTransaction? tx,CancellationToken ct)
    {
        var token=Request.Headers[TokenHeader].ToString();
        if(token.Length is 0 or >128)return null;
        await using var cmd=new NpgsqlCommand("""
            SELECT k.id,k.tenant_id,k.outlet_id,k.name,o.name,t.name,k.idle_minutes FROM hospitality_private.till k
            JOIN public.outlets o ON o.id=k.outlet_id AND o.tenant_id=k.tenant_id AND o.is_active
            JOIN public.tenants t ON t.id=k.tenant_id AND t.is_active
            WHERE k.token_hash=@token
            """,c,tx);
        cmd.Parameters.AddWithValue("token",Digest(token));
        await using var r=await cmd.ExecuteReaderAsync(ct);
        return await r.ReadAsync(ct)
            ?new Till(r.GetGuid(0),r.GetGuid(1),r.GetGuid(2),r.GetString(3),r.GetString(4),r.GetString(5),r.GetInt32(6)):null;
    }

    private IActionResult Off()=>Problem(statusCode:404,detail:"Shared tills are switched off. Sign in with your employee ID.");
    // Not 401: the till screen has no one signed in, and must tell "removed" apart from "session ended".
    private IActionResult Removed()=>Problem(statusCode:410,detail:"This till was removed. Ask an owner or manager to set it up again.");

    [HttpGet("current"),AllowAnonymous]
    public async Task<IActionResult> Screen(CancellationToken ct)
    {
        if(!Enabled(configuration))return Off();
        await using var c=await db.OpenConnectionAsync(ct);
        if(await Current(c,null,ct) is not { } till)return Removed();
        await using var cmd=new NpgsqlCommand($"""
            SELECT p.member_id,COALESCE(NULLIF(pr.full_name,''),p.employee_id),p.temporary,p.pin_length,{PinPolicy.Digits},p.pin_hash<>@notChosen
            FROM hospitality_private.staff_pin p
            JOIN public.profiles pr ON pr.id=(SELECT user_id FROM public.tenant_members WHERE id=p.member_id)
            {Active} AND p.tenant_id=@t AND EXISTS (SELECT FROM public.staff_outlet_assignments here
                WHERE here.tenant_id=p.tenant_id AND here.member_id=p.member_id AND here.outlet_id=@outlet)
            ORDER BY 2
            """,c);
        cmd.Parameters.AddWithValue("t",till.Tenant);
        cmd.Parameters.AddWithValue("outlet",till.Outlet);
        cmd.Parameters.AddWithValue("notChosen",PinPolicy.NotChosen);
        await using var r=await cmd.ExecuteReaderAsync(ct);
        var staff=new List<object>();
        while(await r.ReadAsync(ct))
        {
            int length=r.GetInt32(3),digits=r.GetInt32(4);
            staff.Add(new {memberId=r.GetGuid(0),name=r.GetString(1),firstSignIn=r.GetBoolean(2),hasPin=r.GetBoolean(5),pinDigits=length,
                newPinDigits=r.GetBoolean(2) || length<digits?digits:(int?)null});
        }
        return Ok(new {id=till.Id,name=till.Name,outletId=till.Outlet,outletName=till.OutletName,
            restaurantName=till.Restaurant,idleMinutes=till.IdleMinutes,staff});
    }

    public sealed class TillSignIn
    {
        public Guid MemberId {get;set;}
        /// <summary>Left out by someone with a setup code who hasn't chosen a PIN yet.</summary>
        [MinLength(PinPolicy.Short),RegularExpression(PinPolicy.Format)] public string? Pin {get;set;}
        [MaxLength(64)] public string? SetupCode {get;set;}
        [RegularExpression(PinPolicy.Format)] public string? NewPin {get;set;}
    }

    [HttpPost("sign-in"),AllowAnonymous,EnableRateLimiting("pin")]
    public async Task<IActionResult> SignIn(TillSignIn input,CancellationToken ct)
    {
        if(!Enabled(configuration))return Off();
        IActionResult Denied()=>Problem(statusCode:400,detail:"You can't sign in on this till. Ask your manager or owner.");
        await using var c=await db.OpenConnectionAsync(ct);
        await using var tx=await c.BeginTransactionAsync(ct);
        if(await Current(c,tx,ct) is not { } till)return Removed();
        await using var cmd=new NpgsqlCommand($"""
            SELECT m.user_id,p.pin_hash,p.temporary,p.pairing_hash,p.pair_until>now(),p.employee_id,
                p.pin_length,{PinPolicy.Digits},{PinPolicy.LockMinutes}
            FROM hospitality_private.staff_pin p
            {Active} AND p.tenant_id=@t AND p.member_id=@member
            AND EXISTS (SELECT FROM public.staff_outlet_assignments here
                WHERE here.tenant_id=p.tenant_id AND here.member_id=p.member_id AND here.outlet_id=@outlet)
            FOR UPDATE OF p
            """,c,tx);
        cmd.Parameters.AddWithValue("t",till.Tenant);
        cmd.Parameters.AddWithValue("outlet",till.Outlet);
        cmd.Parameters.AddWithValue("member",input.MemberId);
        Guid user;
        string hash,employee;
        byte[] pairing;
        bool temporary,codeOpen;
        int length,digits,locked;
        await using(var r=await cmd.ExecuteReaderAsync(ct))
        {
            if(!await r.ReadAsync(ct))return Denied();
            user=r.GetGuid(0);
            hash=r.GetString(1);
            temporary=r.GetBoolean(2);
            pairing=r.GetFieldValue<byte[]>(3);
            codeOpen=r.GetBoolean(4);
            employee=r.GetString(5);
            length=r.GetInt32(6);
            digits=r.GetInt32(7);
            locked=r.GetInt32(8);
        }
        if(locked!=0)return Problem(statusCode:400,detail:PinPolicy.Locked(locked));
        // The first sign-in needs the setup code given to that person, with or without a temporary PIN.
        if(temporary && (!codeOpen || !CryptographicOperations.FixedTimeEquals(pairing,Digest((input.SetupCode??"").Trim().ToUpperInvariant()))))
            return Problem(statusCode:400,detail:"Enter the setup code you were given. It works for an hour; ask your manager or owner for a new one.");
        var unchosen=temporary && hash==PinPolicy.NotChosen;
        if(!unchosen && input.Pin is null)return Problem(statusCode:400,detail:temporary?"Enter the temporary PIN you were given.":"Enter your PIN.");
        var (right,outdated)=unchosen?(true,false):hasher.Verify(hash,input.Pin!);
        if(!right)
        {
            var wrong=await PinPolicy.WrongAsync(cmd,input.MemberId,"till",till.Name,till.Outlet,ct);
            await tx.CommitAsync(ct);
            return Problem(statusCode:400,detail:wrong);
        }
        var replace=temporary || length<digits;
        if(StaffPinController.ChosenPin(this,replace,input.NewPin,input.Pin,digits) is { } refused)return refused;
        var token="pin_"+Secret();
        cmd.Parameters.AddWithValue("pin",replace?hasher.Hash(input.NewPin!):outdated?hasher.Hash(input.Pin!):hash);
        cmd.Parameters.AddWithValue("length",replace?input.NewPin!.Length:length);
        cmd.Parameters.AddWithValue("till",till.Id);
        cmd.Parameters.AddWithValue("session",Digest(token));
        // One person at a time: signing in ends whoever used this till before.
        cmd.CommandText="""
            UPDATE hospitality_private.staff_pin SET pin_hash=@pin,pin_length=@length,temporary=false,failures=0,locked_until=NULL,
                pair_until=CASE WHEN temporary THEN now() ELSE pair_until END
            WHERE member_id=@member;
            UPDATE hospitality_private.staff_device SET session_hash=NULL,expires_at=NULL WHERE till_id=@till;
            INSERT INTO hospitality_private.staff_device(member_id,till_id,session_hash,expires_at,last_used_at)
            VALUES(@member,@till,@session,now()+interval '16 hours',now())
            ON CONFLICT (till_id,member_id) WHERE till_id IS NOT NULL
            DO UPDATE SET session_hash=excluded.session_hash,expires_at=excluded.expires_at,last_used_at=excluded.last_used_at;
            UPDATE hospitality_private.till SET last_used_at=now() WHERE id=@till;
            """;
        await cmd.ExecuteNonQueryAsync(ct);
        await SignInLog.AddAsync(c,tx,input.MemberId,"signed_in","till",till.Name,till.Outlet,ct);
        await tx.CommitAsync(ct);
        return Ok(new {userId=user,token,employeeId=employee});
    }
}
