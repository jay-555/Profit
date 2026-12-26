using System.ComponentModel.DataAnnotations;
using System.Security.Cryptography;
using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Admin;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Npgsql;
using static HospitalityOS.Api.Authorization.StaffPinHandler;

namespace HospitalityOS.Api.Controllers;

[ApiController, Route("api/staff-pin"), ResponseCache(NoStore=true,Location=ResponseCacheLocation.None)]
public sealed class StaffPinController(IDbConnectionFactory db, ITenantContext tenant, ICurrentUserService actor,
    ISupabaseAuthAdminClient admin) : ControllerBase
{
    private readonly PasswordHasher<string> hasher=new();
    public sealed class Provision
    {
        [Required,RegularExpression("^[0-9]{6}$")] public string Pin {get;set;}="";
        [MaxLength(100)] public string? Name {get;set;}
        [EmailAddress,MaxLength(254)] public string? Email {get;set;}
        public Guid? MemberId {get;set;}
        public Guid OutletId {get;set;}
        public string? Role {get;set;}
    }

    [HttpGet,Authorize(Policy=PolicyNames.RequireTenant),RequirePermission(Permissions.MembersManage)]
    public async Task<IActionResult> Directory(CancellationToken ct)
    {
        if(tenant.TenantId is not Guid tid)return Forbid();
        await using var c=await db.OpenConnectionAsync(ct);
        await using var cmd=new NpgsqlCommand("""
            SELECT p.member_id,p.employee_id,pr.full_name,p.contact_email,m.role,p.temporary,m.is_active
            FROM hospitality_private.staff_pin p JOIN public.tenant_members m ON m.id=p.member_id
            JOIN public.profiles pr ON pr.id=m.user_id WHERE p.tenant_id=@tenant ORDER BY pr.full_name
            """,c);
        cmd.Parameters.AddWithValue("tenant",tid);
        await using var r=await cmd.ExecuteReaderAsync(ct);
        var rows=new List<object>();
        while(await r.ReadAsync(ct))rows.Add(new {memberId=r.GetGuid(0),employeeId=r.GetString(1),
            name=r.IsDBNull(2)?r.GetString(1):r.GetString(2),email=r.IsDBNull(3)?null:r.GetString(3),
            role=r.GetString(4),temporary=r.GetBoolean(5),active=r.GetBoolean(6)});
        return Ok(rows);
    }

    /// <summary>Roles a PIN account can be created with.</summary>
    public static readonly string[] StaffRoles=["waiter","cashier","manager","kitchen_staff","accountant"];
    /// <summary>Roles a caller holding only staff:register may assign.</summary>
    public static readonly string[] FrontlineRoles=["waiter","cashier","kitchen_staff"];

    /// <summary>Roles the caller may assign: all staff roles with members:manage, frontline roles with staff:register.</summary>
    public static string[] AssignableRoles(IEnumerable<string>? grants)
    {
        var held=grants as ICollection<string> ?? grants?.ToArray() ?? [];
        if(held.Contains(Permissions.MembersManage))return StaffRoles;
        return held.Contains(Permissions.StaffRegister)?FrontlineRoles:[];
    }

    [HttpGet("roles"),Authorize(Policy=PolicyNames.RequireTenant)]
    public async Task<IActionResult> Roles(CancellationToken ct)
    {
        if(tenant.TenantId is not Guid tid)return Forbid();
        var allowed=AssignableRoles(tenant.EffectivePermissions);
        if(allowed.Length==0)return Forbid();
        await using var c=await db.OpenConnectionAsync(ct);
        await using var cmd=new NpgsqlCommand("""
            SELECT role_key,label FROM public.tenant_roles
            WHERE tenant_id=@t AND is_system AND role_key=ANY(@roles) ORDER BY label
            """,c);
        cmd.Parameters.AddWithValue("t",tid);
        cmd.Parameters.AddWithValue("roles",allowed);
        await using var r=await cmd.ExecuteReaderAsync(ct);
        var rows=new List<object>();
        while(await r.ReadAsync(ct))rows.Add(new {id=r.GetString(0),label=r.GetString(1)});
        return Ok(rows);
    }

    [HttpPost,Authorize(Policy=PolicyNames.RequireTenant)]
    public async Task<IActionResult> Save(Provision input,CancellationToken ct)
    {
        if(tenant.TenantId is not Guid tid || actor.UserId is not Guid uid)return Forbid();
        var claimed=AssignableRoles(tenant.EffectivePermissions);
        // Resetting a PIN stays with full member managers.
        if(claimed.Length==0 || (input.MemberId is not null && claimed!=StaffRoles))return Forbid();
        if(input.MemberId is null && (string.IsNullOrWhiteSpace(input.Name) || input.Role is null || !StaffRoles.Contains(input.Role)))
            return Problem(statusCode:400,detail:"Enter a name and choose a staff role.");
        if(input.MemberId is null && !claimed.Contains(input.Role!))
            return Problem(statusCode:403,detail:"You can't register staff with this role.");
        await using var c=await db.OpenConnectionAsync(ct);
        await using var tx=await c.BeginTransactionAsync(ct);
        await using var cmd=new NpgsqlCommand("",c,tx);
        cmd.Parameters.AddWithValue("t",tid);
        cmd.Parameters.AddWithValue("actor",uid);
        // Re-check the caller's live grants inside the transaction rather than trusting the request snapshot.
        cmd.CommandText="""
            SELECT id,hospitality_private.effective_permissions(id) FROM public.tenant_members
            WHERE tenant_id=@t AND user_id=@actor AND is_active FOR SHARE
            """;
        Guid actorMember;
        string[] allowed;
        await using(var r=await cmd.ExecuteReaderAsync(ct))
        {
            if(!await r.ReadAsync(ct))return Forbid();
            actorMember=r.GetGuid(0);
            allowed=AssignableRoles(r.IsDBNull(1)?[]:r.GetFieldValue<string[]>(1));
        }
        if(allowed.Length==0 || (input.MemberId is not null && allowed!=StaffRoles) || (input.MemberId is null && !allowed.Contains(input.Role!)))
            return Forbid();
        cmd.Parameters.AddWithValue("actorMember",actorMember);
        cmd.Parameters.AddWithValue("anyOutlet",allowed==StaffRoles);
        var code=Convert.ToHexString(RandomNumberGenerator.GetBytes(8));
        cmd.Parameters.AddWithValue("pair",Digest(code));
        cmd.Parameters.AddWithValue("hash",hasher.HashPassword("",input.Pin));
        if(input.MemberId is Guid member)
        {
            cmd.Parameters.AddWithValue("member",member);
            cmd.CommandText="""
                UPDATE hospitality_private.staff_pin p SET pin_hash=@hash,pairing_hash=@pair,temporary=true,
                    pair_until=now()+interval '24 hours',session_hash=NULL,expires_at=NULL,failures=0,
                    locked_until=NULL,changed_by=@actor,changed_at=now()
                FROM public.tenant_members m WHERE m.id=p.member_id AND m.tenant_id=p.tenant_id
                    AND p.tenant_id=@t AND p.member_id=@member AND m.is_active AND m.role<>'owner'
                RETURNING p.employee_id
                """;
        }
        else
        {
            cmd.Parameters.AddWithValue("role",input.Role);
            cmd.Parameters.AddWithValue("outlet",input.OutletId);
            cmd.CommandText="""
                SELECT o.id FROM public.outlets o JOIN public.tenant_roles r ON r.tenant_id=o.tenant_id
                WHERE o.id=@outlet AND o.tenant_id=@t AND o.is_active AND r.role_key=@role AND r.is_system
                AND to_regclass('hospitality_private.staff_pin') IS NOT NULL FOR SHARE
                """;
            if(await cmd.ExecuteScalarAsync(ct) is not Guid)
                return Problem(statusCode:409,detail:"Check PIN setup, outlet and role availability.");
            // Callers with staff:register only may add staff to outlets they are assigned to.
            cmd.CommandText="""
                SELECT @anyOutlet OR EXISTS (SELECT 1 FROM public.staff_outlet_assignments a
                    WHERE a.tenant_id=@t AND a.member_id=@actorMember AND a.outlet_id=@outlet)
                """;
            if(await cmd.ExecuteScalarAsync(ct) is not true)
                return Problem(statusCode:403,detail:"You can only register staff at your own outlets.");
            var employee="EMP"+Convert.ToHexString(RandomNumberGenerator.GetBytes(5));
            // Never bind an owner-provided email to a verified Supabase identity.
            var user=await admin.CreateConfirmedUserAsync(employee.ToLowerInvariant()+"."+Guid.NewGuid().ToString("N")+"@staff.invalid",
                Secret()+"a#9",input.Name.Trim(),ct);
            cmd.Parameters.AddWithValue("user",user);
            cmd.Parameters.AddWithValue("employee",employee);
            cmd.Parameters.AddWithValue("email",input.Email?.Trim()??"");
            cmd.CommandText="""
                WITH member AS (
                    INSERT INTO public.tenant_members(tenant_id,user_id,role,is_active)
                    VALUES(@t,@user,@role,true) RETURNING id
                ), assigned AS (
                    INSERT INTO public.staff_outlet_assignments(tenant_id,member_id,outlet_id)
                    SELECT @t,id,@outlet FROM member RETURNING member_id
                )
                INSERT INTO hospitality_private.staff_pin(member_id,tenant_id,employee_id,contact_email,pin_hash,pairing_hash,changed_by)
                SELECT member_id,@t,@employee,NULLIF(@email,''),@hash,@pair,@actor FROM assigned RETURNING employee_id
                """;
        }
        if(await cmd.ExecuteScalarAsync(ct) is not string employeeId)
            return Problem(statusCode:409,detail:"Select an active PIN account in this restaurant.");
        cmd.Parameters.AddWithValue("employeeId",employeeId);
        cmd.Parameters.AddWithValue("action",input.MemberId is null?"member.pin_registered":"member.pin_reset");
        cmd.Parameters.AddWithValue("details",NpgsqlTypes.NpgsqlDbType.Jsonb,System.Text.Json.JsonSerializer.Serialize(
            input.MemberId is null?new {employeeId,role=input.Role,outletId=(Guid?)input.OutletId}:new {employeeId,role=(string?)null,outletId=(Guid?)null}));
        cmd.CommandText="""
            INSERT INTO public.tenant_role_audit(tenant_id,actor_id,action,target,details)
            SELECT @t,@actor,@action,p.member_id::text,@details FROM hospitality_private.staff_pin p
            WHERE p.tenant_id=@t AND p.employee_id=@employeeId
            """;
        await cmd.ExecuteNonQueryAsync(ct);
        await tx.CommitAsync(ct);
        return Ok(new {employeeId,setupCode=code});
    }

    public sealed class Login
    {
        [Required,RegularExpression("^EMP[A-F0-9]{10}$")] public string EmployeeId {get;set;}="";
        [Required,RegularExpression("^[0-9]{6}$")] public string Pin {get;set;}="";
        [Required,MaxLength(64)] public string Device {get;set;}="";
        [RegularExpression("^[0-9]{6}$")] public string? NewPin {get;set;}
    }

    /// <summary>
    /// PINs someone at a shared till would try first: one to three digits repeated (111111, 121212, 123123),
    /// a straight run up or down (123456, 654321, 890123) and doubled steps (112233).
    /// </summary>
    public static bool IsEasyPin(string pin)
    {
        if(pin.Length!=6)return false;
        for(var period=1;period<=3;period++)
            if(Enumerable.Range(period,6-period).All(i=>pin[i]==pin[i-period]))return true;
        bool Run(int step)=>Enumerable.Range(1,5).All(i=>(pin[i]-pin[i-1]+10)%10==step);
        var pairs=pin[0]==pin[1] && pin[2]==pin[3] && pin[4]==pin[5]
            && (pin[2]-pin[0]+10)%10 is 1 or 9 && (pin[2]-pin[0]+10)%10==(pin[4]-pin[2]+10)%10;
        return Run(1) || Run(9) || pairs;
    }

    [HttpPost("login"),AllowAnonymous,EnableRateLimiting("pin")]
    public async Task<IActionResult> SignIn(Login input,CancellationToken ct)
    {
        IActionResult Denied()=>Problem(statusCode:400,detail:"Check your employee ID, PIN and device setup. After five failed attempts wait 15 minutes or contact the owner.");
        await using var c=await db.OpenConnectionAsync(ct);
        await using var tx=await c.BeginTransactionAsync(ct);
        await using var cmd=new NpgsqlCommand($"""
            SELECT m.user_id,p.pin_hash,p.pairing_hash,p.temporary FROM hospitality_private.staff_pin p
            {Active} AND p.employee_id=@id AND (p.locked_until IS NULL OR p.locked_until<=now())
            AND (NOT p.temporary OR p.pair_until>now()) FOR UPDATE OF p
            """,c,tx);
        cmd.Parameters.AddWithValue("id",input.EmployeeId);
        Guid user;
        string hash;
        bool temporary,paired;
        await using(var r=await cmd.ExecuteReaderAsync(ct))
        {
            if(!await r.ReadAsync(ct))return Denied();
            user=r.GetGuid(0);
            hash=r.GetString(1);
            paired=CryptographicOperations.FixedTimeEquals(r.GetFieldValue<byte[]>(2),Digest(input.Device));
            temporary=r.GetBoolean(3);
        }
        // Only the paired browser can guess a PIN, so tries from anywhere else must not lock its owner out.
        if(!paired)return Denied();
        if(hasher.VerifyHashedPassword("",hash,input.Pin)==PasswordVerificationResult.Failed)
        {
            cmd.CommandText="""
                UPDATE hospitality_private.staff_pin SET failures=CASE WHEN failures>=4 THEN 0 ELSE failures+1 END,
                locked_until=CASE WHEN failures>=4 THEN now()+interval '15 minutes' ELSE NULL END WHERE employee_id=@id
                """;
            await cmd.ExecuteNonQueryAsync(ct);
            await tx.CommitAsync(ct);
            return Denied();
        }
        if(temporary && (input.NewPin?.Length!=6 || input.NewPin==input.Pin))
            return Problem(statusCode:400,detail:"Choose a new six-digit PIN different from the temporary PIN.");
        if(temporary && IsEasyPin(input.NewPin!))
            return Problem(statusCode:400,detail:"That PIN is too easy to guess. Avoid repeats like 111111 and runs like 123456.");
        var device=temporary?Secret():input.Device;
        var token="pin_"+Secret();
        cmd.Parameters.AddWithValue("pin",temporary?hasher.HashPassword("",input.NewPin!):hash);
        cmd.Parameters.AddWithValue("session",Digest(token));
        cmd.Parameters.AddWithValue("device",Digest(device));
        cmd.CommandText="""
            UPDATE hospitality_private.staff_pin SET pin_hash=@pin,temporary=false,pairing_hash=@device,
                failures=0,locked_until=NULL,session_hash=@session,expires_at=now()+interval '8 hours'
            WHERE employee_id=@id
            """;
        await cmd.ExecuteNonQueryAsync(ct);
        await tx.CommitAsync(ct);
        return Ok(new {userId=user,token,device});
    }

    [HttpPost("logout"),Authorize(AuthenticationSchemes=NameKey)]
    public async Task<IActionResult> Logout(CancellationToken ct)
    {
        await using var c=await db.OpenConnectionAsync(ct);
        await using var cmd=new NpgsqlCommand("UPDATE hospitality_private.staff_pin SET session_hash=NULL WHERE session_hash=@hash",c);
        cmd.Parameters.AddWithValue("hash",Digest(Request.Headers.Authorization.ToString()[7..]));
        await cmd.ExecuteNonQueryAsync(ct);
        return NoContent();
    }
}
