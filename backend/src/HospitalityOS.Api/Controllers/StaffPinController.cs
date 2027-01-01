using System.ComponentModel.DataAnnotations;
using System.Globalization;
using System.Security.Cryptography;
using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Admin;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Npgsql;
using static HospitalityOS.Api.Authorization.StaffPinHandler;

namespace HospitalityOS.Api.Controllers;

[ApiController, Route("api/staff-pin"), ResponseCache(NoStore=true,Location=ResponseCacheLocation.None)]
public sealed class StaffPinController(IDbConnectionFactory db, ITenantContext tenant, ICurrentUserService actor,
    ISupabaseAuthAdminClient admin, PinHasher hasher) : ControllerBase
{
    public const string CodePattern="^[A-Za-z0-9]{2,12}$";
    /// <summary>Custom codes, plus the older generated EMP codes.</summary>
    public const string SignInCodePattern="^([A-Za-z0-9]{2,12}|[Ee][Mm][Pp][A-Fa-f0-9]{10})$";
    /// <summary>What people type to say who they are: a mobile number as they would write it, or an employee ID.</summary>
    public const string SignInNamePattern="^([A-Za-z0-9]{2,12}|[Ee][Mm][Pp][A-Fa-f0-9]{10}|[+0-9 ()-]{8,24})$";
    /// <summary>A long number is somebody's mobile, so it can't also be another person's employee ID.</summary>
    private static bool LooksLikeMobile(string code)=>code.Length>=8 && code.All(char.IsAsciiDigit);
    private ObjectResult MobileCode()=>Problem(statusCode:400,detail:"An employee ID can't be a mobile number. Use a short one, such as W04.");
    private ObjectResult BadMobile()=>Problem(statusCode:400,detail:"Enter a 10-digit mobile number, or one with its country code such as +971.");
    private ObjectResult MobileTaken()=>Problem(statusCode:409,detail:"Another person in this restaurant already signs in with this mobile number.");
    public static string NormalizeCode(string code)=>code.Trim().ToUpperInvariant();

    /// <summary>The next free code for a role, such as W04 after W03.</summary>
    public static string NextCode(string role,IEnumerable<string> taken)
    {
        var prefix=role switch {"waiter"=>"W","cashier"=>"C","kitchen_staff"=>"K","manager"=>"M","accountant"=>"A",_=>"S"};
        var used=taken.ToHashSet(StringComparer.OrdinalIgnoreCase);
        var highest=used.Select(code=>code.StartsWith(prefix,StringComparison.OrdinalIgnoreCase)
            && int.TryParse(code.AsSpan(prefix.Length),NumberStyles.None,CultureInfo.InvariantCulture,out var n) && n<1_000_000?n:0)
            .DefaultIfEmpty().Max();
        var next=highest+1;
        while(used.Contains(prefix+next.ToString("D2",CultureInfo.InvariantCulture)))next++;
        return prefix+next.ToString("D2",CultureInfo.InvariantCulture);
    }

    /// <summary>One code change or registration at a time per restaurant, so two people can't claim one code.</summary>
    private static async Task<List<(Guid Member,string Code)>> LockCodes(NpgsqlConnection c,NpgsqlTransaction tx,Guid tenantId,CancellationToken ct)
    {
        await using var cmd=new NpgsqlCommand("SELECT pg_advisory_xact_lock(hashtextextended('staff_code:'||@t::text,0))",c,tx);
        cmd.Parameters.AddWithValue("t",tenantId);
        await cmd.ExecuteNonQueryAsync(ct);
        return await ReadCodes(c,tx,tenantId,ct);
    }

    private static async Task<List<(Guid Member,string Code)>> ReadCodes(NpgsqlConnection c,NpgsqlTransaction? tx,Guid tenantId,CancellationToken ct)
    {
        await using var cmd=new NpgsqlCommand("SELECT member_id,employee_id FROM hospitality_private.staff_pin WHERE tenant_id=@t",c,tx);
        cmd.Parameters.AddWithValue("t",tenantId);
        await using var r=await cmd.ExecuteReaderAsync(ct);
        var codes=new List<(Guid,string)>();
        while(await r.ReadAsync(ct))codes.Add((r.GetGuid(0),r.GetString(1)));
        return codes;
    }

    private ObjectResult PinTooShort()=>Problem(statusCode:400,detail:$"This role needs a {PinPolicy.Long}-digit PIN.");
    private ObjectResult TemporaryPinNeeded()=>Problem(statusCode:400,detail:"This person needs a temporary PIN as well as the setup code, because their PIN can approve things at the till.");
    private ObjectResult CodeTaken(string code)=>Problem(statusCode:409,detail:$"Another person in this restaurant already uses {code}. Choose a different code.");

    [HttpGet("next-code"),Authorize(Policy=PolicyNames.RequireTenant)]
    public async Task<IActionResult> SuggestCode([FromQuery] string role,CancellationToken ct)
    {
        if(tenant.TenantId is not Guid tid || !AssignableRoles(tenant.EffectivePermissions).Contains(role))return Forbid();
        await using var c=await db.OpenConnectionAsync(ct);
        return Ok(new {employeeCode=NextCode(role,(await ReadCodes(c,null,tid,ct)).Select(x=>x.Code))});
    }

    public sealed class CodeChange
    {
        [Required,RegularExpression(CodePattern)] public string EmployeeCode {get;set;}="";
    }

    [RequiresSecondStep]
    [HttpPut("{memberId:guid}/code"),Authorize(Policy=PolicyNames.RequireTenant),RequirePermission(Permissions.MembersManage)]
    public async Task<IActionResult> ChangeCode(Guid memberId,CodeChange input,CancellationToken ct)
    {
        if(tenant.TenantId is not Guid tid || actor.UserId is not Guid uid)return Forbid();
        var code=NormalizeCode(input.EmployeeCode);
        if(LooksLikeMobile(code))return MobileCode();
        await using var c=await db.OpenConnectionAsync(ct);
        await using var tx=await c.BeginTransactionAsync(ct);
        var codes=await LockCodes(c,tx,tid,ct);
        if(codes.Any(x=>x.Code==code && x.Member!=memberId))return CodeTaken(code);
        await using var cmd=new NpgsqlCommand("""
            WITH previous AS (
                SELECT p.member_id,p.employee_id FROM hospitality_private.staff_pin p
                JOIN public.tenant_members m ON m.id=p.member_id AND m.tenant_id=p.tenant_id
                WHERE p.tenant_id=@t AND p.member_id=@member AND m.role<>'owner'
                  AND EXISTS (SELECT 1 FROM public.tenant_members a WHERE a.tenant_id=@t AND a.user_id=@actor AND a.is_active
                      AND 'members:manage'=ANY(hospitality_private.effective_permissions(a.id)))
                FOR UPDATE OF p
            ), changed AS (
                UPDATE hospitality_private.staff_pin p SET employee_id=@code,changed_by=@actor,changed_at=now()
                FROM previous WHERE p.member_id=previous.member_id RETURNING p.member_id,previous.employee_id AS old_code
            )
            INSERT INTO public.tenant_role_audit(tenant_id,actor_id,action,target,details)
            SELECT @t,@actor,'member.code_changed',member_id::text,jsonb_build_object('from',old_code,'to',@code::text) FROM changed
            """,c,tx);
        cmd.Parameters.AddWithValue("t",tid);
        cmd.Parameters.AddWithValue("actor",uid);
        cmd.Parameters.AddWithValue("member",memberId);
        cmd.Parameters.AddWithValue("code",code);
        if(await cmd.ExecuteNonQueryAsync(ct)==0)return Problem(statusCode:409,detail:"Select a PIN account in this restaurant.");
        await tx.CommitAsync(ct);
        return Ok(new {employeeId=code});
    }

    public sealed class MobileChange
    {
        /// <summary>Empty removes the number; they sign in with their employee ID.</summary>
        [MaxLength(40)] public string? Mobile {get;set;}
    }

    /// <summary>
    /// Sets the number a person signs in with. Their PIN, devices and employee ID stay. Whoever may reset the PIN may do
    /// this; it gives no way in on its own, because signing in still needs a paired device and the PIN.
    /// </summary>
    [RequiresSecondStep]
    [HttpPut("{memberId:guid}/mobile"),Authorize(Policy=PolicyNames.RequireTenant)]
    public async Task<IActionResult> ChangeMobile(Guid memberId,MobileChange input,CancellationToken ct)
    {
        if(tenant.TenantId is not Guid tid || actor.UserId is not Guid uid)return Forbid();
        var mobile=DiningCustomerRules.NormalizePhone(input.Mobile);
        if(mobile is null && !string.IsNullOrWhiteSpace(input.Mobile))return BadMobile();
        await using var c=await db.OpenConnectionAsync(ct);
        await using var tx=await c.BeginTransactionAsync(ct);
        await using var cmd=new NpgsqlCommand("",c,tx);
        if(await LiveActor(cmd,tid,uid,true,ct) is null)return Forbid();
        cmd.Parameters.AddWithValue("member",memberId);
        cmd.Parameters.AddWithValue("mobile",NpgsqlTypes.NpgsqlDbType.Text,(object?)mobile??DBNull.Value);
        // The activity log says that the number changed, never the number.
        cmd.CommandText=$"""
            WITH changed AS (
                UPDATE hospitality_private.staff_pin p SET mobile=@mobile,changed_by=@actor,changed_at=now()
                FROM public.tenant_members m WHERE m.id=p.member_id AND m.tenant_id=p.tenant_id AND p.tenant_id=@t
                  AND p.member_id=@member AND m.role<>'owner' AND {Resettable} RETURNING p.member_id
            )
            INSERT INTO public.tenant_role_audit(tenant_id,actor_id,action,target,details)
            SELECT @t,@actor,'member.mobile_changed',member_id::text,jsonb_build_object() FROM changed
            """;
        try
        {
            if(await cmd.ExecuteNonQueryAsync(ct)==0)return Problem(statusCode:409,detail:"Select a PIN account that you can manage.");
        }
        catch(PostgresException e) when(e.ConstraintName=="staff_pin_tenant_mobile_key"){return MobileTaken();}
        await tx.CommitAsync(ct);
        return Ok(new {mobile});
    }

    public sealed class Provision
    {
        /// <summary>A temporary PIN, only needed where <see cref="PinPolicy.NeedsTemporary"/> says so. Without one the setup code is enough to choose a PIN.</summary>
        [MinLength(PinPolicy.Short),RegularExpression(PinPolicy.Format)] public string? Pin {get;set;}
        [MaxLength(100)] public string? Name {get;set;}
        [EmailAddress,MaxLength(254)] public string? Email {get;set;}
        /// <summary>The number they sign in with. Without one they use their employee ID. Only for a new person.</summary>
        [MaxLength(40)] public string? Mobile {get;set;}
        public Guid? MemberId {get;set;}
        public Guid OutletId {get;set;}
        public string? Role {get;set;}
        /// <summary>Chosen by an owner or admin. Left empty, the next free code for the role is used.</summary>
        [RegularExpression(CodePattern)] public string? EmployeeCode {get;set;}
    }

    /// <summary>
    /// Whose PIN the caller may reset. Full member managers: anyone. Everyone else with staff:register: waiters,
    /// cashiers and kitchen staff who work only at the caller's outlets and hold no extra role or grant there,
    /// because whoever resets a PIN can sign in as that person.
    /// </summary>
    internal const string Resettable="""
        (@anyOutlet OR (m.role=ANY(@frontline) AND m.user_id<>@actor
          AND EXISTS (SELECT FROM public.staff_outlet_assignments x WHERE x.tenant_id=m.tenant_id AND x.member_id=m.id)
          AND NOT EXISTS (SELECT FROM public.staff_outlet_assignments x
              LEFT JOIN public.tenant_roles r ON r.tenant_id=x.tenant_id AND r.id=x.role_id
              WHERE x.tenant_id=m.tenant_id AND x.member_id=m.id AND (
                  (x.role_id IS NOT NULL AND (r.role_key IS NULL OR NOT r.role_key=ANY(@frontline)))
                  OR NOT EXISTS (SELECT FROM public.staff_outlet_assignments mine
                      WHERE mine.tenant_id=m.tenant_id AND mine.member_id=@actorMember AND mine.outlet_id=x.outlet_id)))
          AND NOT EXISTS (SELECT FROM public.tenant_permission_overrides g
              WHERE g.member_id=m.id AND g.allowed AND (g.expires_at IS NULL OR g.expires_at>now()))))
        """;

    /// <summary>
    /// The caller's membership and the roles they may manage, read live rather than from the request snapshot.
    /// Adds the parameters <see cref="Resettable"/> needs. False when they may manage nobody.
    /// </summary>
    internal static async Task<(Guid Member,string[] Roles)?> LiveActor(NpgsqlCommand cmd,Guid tenantId,Guid userId,bool share,CancellationToken ct)
    {
        cmd.Parameters.AddWithValue("t",tenantId);
        cmd.Parameters.AddWithValue("actor",userId);
        cmd.CommandText="""
            SELECT id,hospitality_private.effective_permissions(id) FROM public.tenant_members
            WHERE tenant_id=@t AND user_id=@actor AND is_active
            """+(share?" FOR SHARE":"");
        (Guid,string[]) found;
        await using(var r=await cmd.ExecuteReaderAsync(ct))
        {
            if(!await r.ReadAsync(ct))return null;
            found=(r.GetGuid(0),AssignableRoles(r.IsDBNull(1)?[]:r.GetFieldValue<string[]>(1)));
        }
        if(found.Item2.Length==0)return null;
        cmd.Parameters.AddWithValue("actorMember",found.Item1);
        cmd.Parameters.AddWithValue("anyOutlet",found.Item2==StaffRoles);
        cmd.Parameters.AddWithValue("frontline",FrontlineRoles);
        return found;
    }

    /// <summary>A name people recognise in their device list, such as "Chrome on Android".</summary>
    public static string DeviceLabel(string? userAgent)
    {
        var agent=userAgent??"";
        var browser=agent.Contains("Edg/")?"Edge":agent.Contains("Firefox/")?"Firefox":agent.Contains("Chrome/")||agent.Contains("CriOS/")?"Chrome"
            :agent.Contains("Safari/")?"Safari":"Browser";
        var system=agent.Contains("Android")?"Android":agent.Contains("iPhone")?"iPhone":agent.Contains("iPad")?"iPad"
            :agent.Contains("Windows")?"Windows":agent.Contains("Mac OS")?"Mac":agent.Contains("Linux")?"Linux":"";
        return system.Length==0?browser:browser+" on "+system;
    }

    [HttpGet,Authorize(Policy=PolicyNames.RequireTenant)]
    public async Task<IActionResult> Directory(CancellationToken ct)
    {
        if(tenant.TenantId is not Guid tid || actor.UserId is not Guid uid)return Forbid();
        if(AssignableRoles(tenant.EffectivePermissions).Length==0)return Forbid();
        await using var c=await db.OpenConnectionAsync(ct);
        await using var cmd=new NpgsqlCommand("",c);
        if(await LiveActor(cmd,tid,uid,false,ct) is null)return Forbid();
        cmd.CommandText=$"""
            SELECT p.member_id,p.employee_id,pr.full_name,p.contact_email,m.role,p.temporary,m.is_active,
                {PinPolicy.Digits},{PinPolicy.LockMinutes},p.approval_locked_until>now(),p.mobile,{PinPolicy.NeedsTemporary}
            FROM hospitality_private.staff_pin p JOIN public.tenant_members m ON m.id=p.member_id
            JOIN public.profiles pr ON pr.id=m.user_id WHERE p.tenant_id=@t AND {Resettable} ORDER BY pr.full_name
            """;
        await using var r=await cmd.ExecuteReaderAsync(ct);
        var rows=new List<object>();
        while(await r.ReadAsync(ct))rows.Add(new {memberId=r.GetGuid(0),employeeId=r.GetString(1),
            name=r.IsDBNull(2)?r.GetString(1):r.GetString(2),email=r.IsDBNull(3)?null:r.GetString(3),
            role=r.GetString(4),temporary=r.GetBoolean(5),active=r.GetBoolean(6),
            pinDigits=r.GetInt32(7),lockedMinutes=r.GetInt32(8),approvalsLocked=!r.IsDBNull(9) && r.GetBoolean(9),
            mobile=r.IsDBNull(10)?null:r.GetString(10),needsTemporaryPin=r.GetBoolean(11)});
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

    [RequiresSecondStep]
    [HttpPost,Authorize(Policy=PolicyNames.RequireTenant)]
    public async Task<IActionResult> Save(Provision input,CancellationToken ct)
    {
        ObjectResult NotTheirs()=>Problem(statusCode:409,detail:"Select an active PIN account that you can manage.");
        if(tenant.TenantId is not Guid tid || actor.UserId is not Guid uid)return Forbid();
        var claimed=AssignableRoles(tenant.EffectivePermissions);
        if(claimed.Length==0)return Forbid();
        if(input.MemberId is null && (string.IsNullOrWhiteSpace(input.Name) || input.Role is null || !StaffRoles.Contains(input.Role)))
            return Problem(statusCode:400,detail:"Enter a name and choose a staff role.");
        if(input.MemberId is null && !claimed.Contains(input.Role!))
            return Problem(statusCode:403,detail:"You can't register staff with this role.");
        if(input.MemberId is null && input.Pin is null && PinPolicy.NeedsTemporaryFor(input.Role!))return TemporaryPinNeeded();
        if(input.MemberId is null && input.Pin?.Length<PinPolicy.DigitsFor(input.Role!))return PinTooShort();
        var mobile=DiningCustomerRules.NormalizePhone(input.Mobile);
        if(input.MemberId is null && mobile is null && !string.IsNullOrWhiteSpace(input.Mobile))return BadMobile();
        await using var c=await db.OpenConnectionAsync(ct);
        await using var tx=await c.BeginTransactionAsync(ct);
        await using var cmd=new NpgsqlCommand("",c,tx);
        // Re-check the caller's live grants inside the transaction rather than trusting the request snapshot.
        if(await LiveActor(cmd,tid,uid,true,ct) is not { Roles: var allowed })return Forbid();
        if(input.MemberId is null && !allowed.Contains(input.Role!))return Forbid();
        var chosen=input.MemberId is null && !string.IsNullOrWhiteSpace(input.EmployeeCode)?NormalizeCode(input.EmployeeCode):null;
        if(chosen is not null && allowed!=StaffRoles)
            return Problem(statusCode:403,detail:"Only an owner or admin can choose an employee code.");
        if(chosen is not null && LooksLikeMobile(chosen))return MobileCode();
        var code=Convert.ToHexString(RandomNumberGenerator.GetBytes(8));
        cmd.Parameters.AddWithValue("pair",Digest(code));
        cmd.Parameters.AddWithValue("hash",input.Pin is null?PinPolicy.NotChosen:hasher.Hash(input.Pin));
        int digits;
        if(input.MemberId is Guid member)
        {
            cmd.Parameters.AddWithValue("member",member);
            cmd.CommandText=$"SELECT {PinPolicy.Digits},{PinPolicy.NeedsTemporary} FROM public.tenant_members m WHERE m.tenant_id=@t AND m.id=@member AND {Resettable}";
            bool needsTemporary;
            await using(var r=await cmd.ExecuteReaderAsync(ct))
            {
                if(!await r.ReadAsync(ct))return NotTheirs();
                digits=r.GetInt32(0);needsTemporary=r.GetBoolean(1);
            }
            if(input.Pin is null && needsTemporary)return TemporaryPinNeeded();
            if(input.Pin?.Length<digits)return PinTooShort();
            cmd.Parameters.AddWithValue("length",input.Pin?.Length??digits);
            cmd.CommandText=$"""
                UPDATE hospitality_private.staff_pin p SET pin_hash=@hash,pin_length=@length,pairing_hash=@pair,temporary=true,
                    pair_until=now()+{PinPolicy.SetupCodeLife},session_hash=NULL,expires_at=NULL,failures=0,
                    locked_until=NULL,approval_failures=0,approval_locked_until=NULL,changed_by=@actor,changed_at=now()
                FROM public.tenant_members m WHERE m.id=p.member_id AND m.tenant_id=p.tenant_id
                    AND p.tenant_id=@t AND p.member_id=@member AND m.is_active AND m.role<>'owner' AND {Resettable}
                RETURNING p.employee_id
                """;
        }
        else
        {
            digits=PinPolicy.DigitsFor(input.Role!);
            cmd.Parameters.AddWithValue("length",input.Pin?.Length??digits);
            cmd.Parameters.AddWithValue("role",input.Role!);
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
            var codes=(await LockCodes(c,tx,tid,ct)).Select(x=>x.Code).ToList();
            var employee=chosen??NextCode(input.Role!,codes);
            if(codes.Contains(employee))return CodeTaken(employee);
            // Asked before the account is made at the sign-in service, which this transaction can't undo.
            cmd.Parameters.AddWithValue("mobile",mobile??"");
            cmd.CommandText="SELECT EXISTS (SELECT FROM hospitality_private.staff_pin WHERE tenant_id=@t AND mobile=@mobile)";
            if(await cmd.ExecuteScalarAsync(ct) is true)return MobileTaken();
            // Never bind an owner-provided email to a verified Supabase identity.
            var user=await admin.CreateConfirmedUserAsync(employee.ToLowerInvariant()+"."+Guid.NewGuid().ToString("N")+"@staff.invalid",
                Secret()+"a#9",input.Name!.Trim(),ct);
            cmd.Parameters.AddWithValue("user",user);
            cmd.Parameters.AddWithValue("employee",employee);
            cmd.Parameters.AddWithValue("email",input.Email?.Trim()??"");
            cmd.CommandText=$"""
                WITH member AS (
                    INSERT INTO public.tenant_members(tenant_id,user_id,role,is_active)
                    VALUES(@t,@user,@role,true) RETURNING id
                ), assigned AS (
                    INSERT INTO public.staff_outlet_assignments(tenant_id,member_id,outlet_id)
                    SELECT @t,id,@outlet FROM member RETURNING member_id
                )
                INSERT INTO hospitality_private.staff_pin(member_id,tenant_id,employee_id,contact_email,mobile,pin_hash,pin_length,pairing_hash,pair_until,changed_by)
                SELECT member_id,@t,@employee,NULLIF(@email,''),NULLIF(@mobile,''),@hash,@length,@pair,now()+{PinPolicy.SetupCodeLife},@actor FROM assigned RETURNING employee_id
                """;
        }
        if(await cmd.ExecuteScalarAsync(ct) is not string employeeId)return NotTheirs();
        cmd.Parameters.AddWithValue("employeeId",employeeId);
        if(input.MemberId is not null)
        {
            // A reset signs the person out everywhere and forgets their devices.
            cmd.CommandText="DELETE FROM hospitality_private.staff_device WHERE member_id=@member";
            await cmd.ExecuteNonQueryAsync(ct);
        }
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
        return Ok(new {employeeId,setupCode=code,newPinDigits=input.Pin is null?digits:(int?)null});
    }

    [HttpGet("{memberId:guid}/devices"),Authorize(Policy=PolicyNames.RequireTenant)]
    public async Task<IActionResult> Devices(Guid memberId,CancellationToken ct)
    {
        if(tenant.TenantId is not Guid tid || actor.UserId is not Guid uid)return Forbid();
        await using var c=await db.OpenConnectionAsync(ct);
        await using var cmd=new NpgsqlCommand("",c);
        if(await LiveActor(cmd,tid,uid,false,ct) is null)return Forbid();
        cmd.Parameters.AddWithValue("member",memberId);
        cmd.CommandText=$"""
            SELECT d.id,d.label,d.created_at,d.last_used_at,d.session_hash IS NOT NULL AND d.expires_at>now()
            FROM hospitality_private.staff_device d JOIN hospitality_private.staff_pin p ON p.member_id=d.member_id
            JOIN public.tenant_members m ON m.id=p.member_id
            WHERE p.tenant_id=@t AND p.member_id=@member AND d.till_id IS NULL AND {Resettable}
            ORDER BY d.created_at DESC
            """;
        await using var r=await cmd.ExecuteReaderAsync(ct);
        var rows=new List<object>();
        while(await r.ReadAsync(ct))rows.Add(new {id=r.GetGuid(0),label=r.GetString(1),addedAt=r.GetDateTime(2),
            lastUsedAt=r.IsDBNull(3)?(DateTime?)null:r.GetDateTime(3),signedIn=r.GetBoolean(4)});
        return Ok(rows);
    }

    [RequiresSecondStep]
    [HttpDelete("{memberId:guid}/devices/{deviceId:guid}"),Authorize(Policy=PolicyNames.RequireTenant)]
    public async Task<IActionResult> RemoveDevice(Guid memberId,Guid deviceId,CancellationToken ct)
    {
        if(tenant.TenantId is not Guid tid || actor.UserId is not Guid uid)return Forbid();
        await using var c=await db.OpenConnectionAsync(ct);
        await using var tx=await c.BeginTransactionAsync(ct);
        await using var cmd=new NpgsqlCommand("",c,tx);
        if(await LiveActor(cmd,tid,uid,true,ct) is null)return Forbid();
        cmd.Parameters.AddWithValue("member",memberId);
        cmd.Parameters.AddWithValue("device",deviceId);
        cmd.CommandText=$"""
            WITH removed AS (
                DELETE FROM hospitality_private.staff_device d USING hospitality_private.staff_pin p, public.tenant_members m
                WHERE d.id=@device AND d.member_id=@member AND d.till_id IS NULL AND p.member_id=d.member_id
                  AND p.tenant_id=@t AND m.id=p.member_id AND {Resettable}
                RETURNING d.member_id,d.label
            )
            INSERT INTO public.tenant_role_audit(tenant_id,actor_id,action,target,details)
            SELECT @t,@actor,'member.device_removed',member_id::text,jsonb_build_object('device',label) FROM removed
            """;
        if(await cmd.ExecuteNonQueryAsync(ct)==0)return Problem(statusCode:409,detail:"That device is already gone or isn't yours to remove.");
        await tx.CommitAsync(ct);
        return NoContent();
    }

    /// <summary>A one-time code that pairs one more device. The person still needs their own PIN.</summary>
    [RequiresSecondStep]
    [HttpPost("{memberId:guid}/device-code"),Authorize(Policy=PolicyNames.RequireTenant)]
    public async Task<IActionResult> AddDeviceCode(Guid memberId,CancellationToken ct)
    {
        if(tenant.TenantId is not Guid tid || actor.UserId is not Guid uid)return Forbid();
        await using var c=await db.OpenConnectionAsync(ct);
        await using var tx=await c.BeginTransactionAsync(ct);
        await using var cmd=new NpgsqlCommand("",c,tx);
        if(await LiveActor(cmd,tid,uid,true,ct) is null)return Forbid();
        var code=Convert.ToHexString(RandomNumberGenerator.GetBytes(8));
        cmd.Parameters.AddWithValue("member",memberId);
        cmd.Parameters.AddWithValue("pair",Digest(code));
        cmd.CommandText=$"""
            UPDATE hospitality_private.staff_pin p SET pairing_hash=@pair,pair_until=now()+{PinPolicy.SetupCodeLife},
                changed_by=@actor,changed_at=now()
            FROM public.tenant_members m WHERE m.id=p.member_id AND m.tenant_id=p.tenant_id AND p.tenant_id=@t
                AND p.member_id=@member AND m.is_active AND m.role<>'owner' AND NOT p.temporary AND {Resettable}
            RETURNING p.employee_id
            """;
        if(await cmd.ExecuteScalarAsync(ct) is not string employeeId)
            return Problem(statusCode:409,detail:"Add a device after their first sign-in, or reset the PIN instead.");
        cmd.CommandText="""
            INSERT INTO public.tenant_role_audit(tenant_id,actor_id,action,target,details)
            VALUES(@t,@actor,'member.device_code_issued',@member::text,'{}'::jsonb)
            """;
        await cmd.ExecuteNonQueryAsync(ct);
        await tx.CommitAsync(ct);
        return Ok(new {employeeId,setupCode=code});
    }

    public sealed class Login
    {
        /// <summary>A mobile number or an employee ID. The name is from before mobile numbers.</summary>
        [Required,RegularExpression(SignInNamePattern)] public string EmployeeId {get;set;}="";
        /// <summary>Left out by someone with a setup code who hasn't chosen a PIN yet.</summary>
        [MinLength(PinPolicy.Short),RegularExpression(PinPolicy.Format)] public string? Pin {get;set;}
        [Required,MaxLength(64)] public string Device {get;set;}="";
        /// <summary>Other pairings this browser holds. Codes repeat between restaurants and can change.</summary>
        [MaxLength(20)] public string[]? OtherDevices {get;set;}
        [RegularExpression(PinPolicy.Format)] public string? NewPin {get;set;}
    }

    /// <summary>
    /// Checks the PIN a person chose while signing in. They choose one after a reset, or when their role now needs a
    /// longer PIN; the answer then says how many digits so the page can ask. Otherwise a new PIN is refused rather than
    /// ignored, so nobody leaves believing they changed it.
    /// </summary>
    internal static IActionResult? ChosenPin(ControllerBase page,bool replace,string? chosen,string? current,int digits)
    {
        if(!replace)return chosen is null?null:page.Problem(statusCode:400,
            detail:"You already have your own PIN. Sign in with it, then use Change my PIN in the account menu.");
        if(PinPolicy.Refuse(chosen,current,digits) is not { } why)return null;
        var answer=new ProblemDetails {Status=400,Detail=why};
        answer.Extensions["newPinDigits"]=digits;
        return new ObjectResult(answer) {StatusCode=400};
    }

    [HttpPost("login"),AllowAnonymous,EnableRateLimiting("pin")]
    public async Task<IActionResult> SignIn(Login input,CancellationToken ct)
    {
        IActionResult Denied()=>Problem(statusCode:400,detail:"Check your mobile number or employee ID, and your setup code. A code works once, for an hour. Ask your manager or owner for a new one.");
        await using var c=await db.OpenConnectionAsync(ct);
        await using var tx=await c.BeginTransactionAsync(ct);
        // The pairing picks the person, because two restaurants may use the same code. It also means only a
        // paired browser can guess a PIN, so tries from anywhere else never lock its owner out.
        var devices=new[]{input.Device}.Concat(input.OtherDevices??[]).Where(d=>d is {Length:>0 and <=64}).ToArray();
        await using var cmd=new NpgsqlCommand($"""
            SELECT m.user_id,p.pin_hash,p.temporary,p.member_id,d.id,d.device_hash,p.pin_length,{PinPolicy.Digits},{PinPolicy.LockMinutes},p.employee_id
            FROM hospitality_private.staff_pin p
            LEFT JOIN hospitality_private.staff_device d ON d.member_id=p.member_id AND d.device_hash=ANY(@devices)
            {Active} AND (p.employee_id=@id OR p.mobile=@mobile)
            AND ((d.id IS NOT NULL AND NOT p.temporary) OR (p.pairing_hash=ANY(@devices) AND p.pair_until>now()))
            ORDER BY d.id IS NULL LIMIT 1 FOR UPDATE OF p
            """,c,tx);
        cmd.Parameters.AddWithValue("id",NormalizeCode(input.EmployeeId));
        cmd.Parameters.AddWithValue("mobile",DiningCustomerRules.NormalizePhone(input.EmployeeId)??"");
        cmd.Parameters.AddWithValue("devices",NpgsqlTypes.NpgsqlDbType.Array|NpgsqlTypes.NpgsqlDbType.Bytea,devices.Select(Digest).ToArray());
        Guid user,signingIn;
        Guid? paired;
        string hash,employee,matched="";
        bool temporary;
        int length,digits,locked;
        await using(var r=await cmd.ExecuteReaderAsync(ct))
        {
            if(!await r.ReadAsync(ct))return Denied();
            user=r.GetGuid(0);
            hash=r.GetString(1);
            temporary=r.GetBoolean(2);
            signingIn=r.GetGuid(3);
            paired=r.IsDBNull(4)?null:r.GetGuid(4);
            length=r.GetInt32(6);
            digits=r.GetInt32(7);
            locked=r.GetInt32(8);
            employee=r.GetString(9);
            if(paired is not null)
            {
                var pairing=r.GetFieldValue<byte[]>(5);
                matched=devices.First(d=>CryptographicOperations.FixedTimeEquals(pairing,Digest(d)));
            }
        }
        // Only a paired device or an unused setup code gets this far, so this tells a stranger nothing.
        if(locked!=0)return Problem(statusCode:400,detail:PinPolicy.Locked(locked));
        cmd.Parameters.AddWithValue("member",signingIn);
        // Nothing to check for someone who has yet to choose a PIN: their one-time setup code got them here.
        var unchosen=temporary && hash==PinPolicy.NotChosen;
        if(!unchosen && input.Pin is null)
        {
            // Tells the page which PIN to ask for next.
            var ask=new ProblemDetails {Status=400,Detail=temporary?"Enter the temporary PIN you were given.":"Enter your PIN."};
            ask.Extensions["pinNeeded"]=temporary?"temporary":"usual";
            return new ObjectResult(ask) {StatusCode=400};
        }
        var (right,outdated)=unchosen?(true,false):hasher.Verify(hash,input.Pin!);
        if(!right)
        {
            var wrong=await PinPolicy.WrongAsync(cmd,signingIn,"pin",DeviceLabel(HttpContext?.Request.Headers.UserAgent.ToString()),null,ct);
            await tx.CommitAsync(ct);
            return Problem(statusCode:400,detail:wrong);
        }
        var replace=temporary || length<digits;
        if(ChosenPin(this,replace,input.NewPin,input.Pin,digits) is { } refused)return refused;
        var device=paired is null?Secret():matched;
        var token="pin_"+Secret();
        cmd.Parameters.AddWithValue("pin",replace?hasher.Hash(input.NewPin!):outdated?hasher.Hash(input.Pin!):hash);
        cmd.Parameters.AddWithValue("length",replace?input.NewPin!.Length:length);
        cmd.Parameters.AddWithValue("session",Digest(token));
        cmd.Parameters.AddWithValue("device",Digest(device));
        // A setup code is spent once used; an ordinary sign-in leaves a waiting code alone.
        cmd.Parameters.AddWithValue("spend",paired is null);
        cmd.CommandText="""
            UPDATE hospitality_private.staff_pin SET pin_hash=@pin,pin_length=@length,temporary=false,failures=0,locked_until=NULL,
                pair_until=CASE WHEN @spend THEN now() ELSE pair_until END
            WHERE member_id=@member
            """;
        await cmd.ExecuteNonQueryAsync(ct);
        if(paired is Guid existing)
        {
            cmd.Parameters.AddWithValue("row",existing);
            cmd.CommandText="""
                UPDATE hospitality_private.staff_device SET session_hash=@session,expires_at=now()+interval '16 hours',
                    last_used_at=now() WHERE id=@row
                """;
        }
        else
        {
            cmd.Parameters.AddWithValue("label",DeviceLabel(HttpContext?.Request.Headers.UserAgent.ToString()));
            // Ten devices is plenty for one person; the longest unused one makes room.
            cmd.CommandText="""
                DELETE FROM hospitality_private.staff_device WHERE id IN (
                    SELECT id FROM hospitality_private.staff_device WHERE member_id=@member AND till_id IS NULL
                    ORDER BY COALESCE(last_used_at,created_at) DESC OFFSET 9);
                INSERT INTO hospitality_private.staff_device(member_id,device_hash,label,session_hash,expires_at,last_used_at)
                VALUES(@member,@device,@label,@session,now()+interval '16 hours',now())
                """;
        }
        await cmd.ExecuteNonQueryAsync(ct);
        await SignInLog.AddAsync(c,tx,signingIn,"signed_in","pin",DeviceLabel(HttpContext?.Request.Headers.UserAgent.ToString()),null,ct);
        await tx.CommitAsync(ct);
        return Ok(new {userId=user,token,device,employeeId=employee});
    }

    public sealed class PinChange
    {
        [Required,RegularExpression(PinPolicy.Format)] public string CurrentPin {get;set;}="";
        [Required,RegularExpression(PinPolicy.Format)] public string NewPin {get;set;}="";
    }

    /// <summary>How many digits the signed-in person's PIN needs.</summary>
    [HttpGet("my-pin"),Authorize(AuthenticationSchemes=NameKey)]
    public async Task<IActionResult> MyPin(CancellationToken ct)
    {
        await using var c=await db.OpenConnectionAsync(ct);
        await using var cmd=new NpgsqlCommand($"""
            SELECT {PinPolicy.Digits} FROM public.tenant_members m
            JOIN hospitality_private.staff_device d ON d.member_id=m.id WHERE d.session_hash=@hash
            """,c);
        cmd.Parameters.AddWithValue("hash",Digest(Request.Headers.Authorization.ToString()[7..]));
        return await cmd.ExecuteScalarAsync(ct) is int digits?Ok(new {digits}):Problem(statusCode:409,detail:"Sign in again, then change your PIN.");
    }

    /// <summary>Signed-in staff change their own PIN. This sign-in stays; their sign-ins elsewhere end.</summary>
    [HttpPost("my-pin"),Authorize(AuthenticationSchemes=NameKey),EnableRateLimiting("pin")]
    public async Task<IActionResult> ChangeMyPin(PinChange input,CancellationToken ct)
    {
        await using var c=await db.OpenConnectionAsync(ct);
        await using var tx=await c.BeginTransactionAsync(ct);
        await using var cmd=new NpgsqlCommand($"""
            SELECT p.member_id,p.tenant_id,m.user_id,p.pin_hash,{PinPolicy.LockMinutes},{PinPolicy.Digits}
            FROM hospitality_private.staff_pin p JOIN public.tenant_members m ON m.id=p.member_id
            JOIN hospitality_private.staff_device d ON d.member_id=p.member_id
            WHERE d.session_hash=@hash FOR UPDATE OF p
            """,c,tx);
        cmd.Parameters.AddWithValue("hash",Digest(Request.Headers.Authorization.ToString()[7..]));
        Guid member,tenantId,user;
        string hash;
        int locked,digits;
        await using(var r=await cmd.ExecuteReaderAsync(ct))
        {
            if(!await r.ReadAsync(ct))return Problem(statusCode:409,detail:"Sign in again, then change your PIN.");
            member=r.GetGuid(0);tenantId=r.GetGuid(1);user=r.GetGuid(2);hash=r.GetString(3);locked=r.GetInt32(4);digits=r.GetInt32(5);
        }
        if(locked!=0)return Problem(statusCode:400,detail:PinPolicy.Locked(locked));
        cmd.Parameters.AddWithValue("member",member);
        if(!hasher.Verify(hash,input.CurrentPin).Right)
        {
            var wrong=await PinPolicy.WrongAsync(cmd,member,"account",DeviceLabel(HttpContext?.Request.Headers.UserAgent.ToString()),null,ct);
            await tx.CommitAsync(ct);
            return Problem(statusCode:400,detail:wrong.Replace("Wrong PIN.","That isn't your current PIN.",StringComparison.Ordinal));
        }
        if(PinPolicy.Refuse(input.NewPin,input.CurrentPin,digits) is { } why)return Problem(statusCode:400,detail:why);
        cmd.Parameters.AddWithValue("pin",hasher.Hash(input.NewPin));
        cmd.Parameters.AddWithValue("length",input.NewPin.Length);
        cmd.Parameters.AddWithValue("t",tenantId);
        cmd.Parameters.AddWithValue("actor",user);
        cmd.CommandText="""
            UPDATE hospitality_private.staff_pin SET pin_hash=@pin,pin_length=@length,failures=0,locked_until=NULL,
                changed_by=@actor,changed_at=now() WHERE member_id=@member;
            UPDATE hospitality_private.staff_device SET session_hash=NULL,expires_at=NULL
            WHERE member_id=@member AND session_hash<>@hash;
            INSERT INTO public.tenant_role_audit(tenant_id,actor_id,action,target,details)
            VALUES(@t,@actor,'member.pin_changed',@member::text,'{}'::jsonb);
            """;
        await cmd.ExecuteNonQueryAsync(ct);
        await tx.CommitAsync(ct);
        return NoContent();
    }

    /// <summary>Lets a person try again after too many wrong PINs, at sign-in and at approvals. Their PIN stays the same.</summary>
    [RequiresSecondStep]
    [HttpPost("{memberId:guid}/unlock"),Authorize(Policy=PolicyNames.RequireTenant)]
    public async Task<IActionResult> Unlock(Guid memberId,CancellationToken ct)
    {
        if(tenant.TenantId is not Guid tid || actor.UserId is not Guid uid)return Forbid();
        await using var c=await db.OpenConnectionAsync(ct);
        await using var tx=await c.BeginTransactionAsync(ct);
        await using var cmd=new NpgsqlCommand("",c,tx);
        if(await LiveActor(cmd,tid,uid,true,ct) is null)return Forbid();
        cmd.Parameters.AddWithValue("member",memberId);
        cmd.CommandText=$"""
            WITH unlocked AS (
                UPDATE hospitality_private.staff_pin p SET failures=0,locked_until=NULL,approval_failures=0,approval_locked_until=NULL
                FROM public.tenant_members m WHERE m.id=p.member_id AND m.tenant_id=p.tenant_id AND p.tenant_id=@t
                  AND p.member_id=@member AND {Resettable} RETURNING p.member_id
            )
            INSERT INTO public.tenant_role_audit(tenant_id,actor_id,action,target,details)
            SELECT @t,@actor,'member.pin_unlocked',member_id::text,jsonb_build_object() FROM unlocked
            """;
        if(await cmd.ExecuteNonQueryAsync(ct)==0)return Problem(statusCode:409,detail:"Select a PIN account that you can manage.");
        await tx.CommitAsync(ct);
        return NoContent();
    }

    /// <summary>Ends a person's PIN sign-ins on every device and till. Their devices stay paired.</summary>
    [RequiresSecondStep]
    [HttpPost("{memberId:guid}/sign-out"),Authorize(Policy=PolicyNames.RequireTenant)]
    public async Task<IActionResult> SignOutStaff(Guid memberId,CancellationToken ct)
    {
        if(tenant.TenantId is not Guid tid || actor.UserId is not Guid uid)return Forbid();
        await using var c=await db.OpenConnectionAsync(ct);
        await using var tx=await c.BeginTransactionAsync(ct);
        await using var cmd=new NpgsqlCommand("",c,tx);
        if(await LiveActor(cmd,tid,uid,true,ct) is null)return Forbid();
        cmd.Parameters.AddWithValue("member",memberId);
        cmd.CommandText=$"""
            SELECT p.member_id FROM hospitality_private.staff_pin p JOIN public.tenant_members m ON m.id=p.member_id
            WHERE p.tenant_id=@t AND p.member_id=@member AND {Resettable} FOR UPDATE OF p
            """;
        if(await cmd.ExecuteScalarAsync(ct) is not Guid)return Problem(statusCode:409,detail:"Select a PIN account that you can manage.");
        cmd.CommandText="""
            UPDATE hospitality_private.staff_device SET session_hash=NULL,expires_at=NULL WHERE member_id=@member;
            INSERT INTO public.tenant_role_audit(tenant_id,actor_id,action,target,details)
            VALUES(@t,@actor,'member.signed_out',@member::text,'{}'::jsonb);
            """;
        await cmd.ExecuteNonQueryAsync(ct);
        await tx.CommitAsync(ct);
        return NoContent();
    }

    /// <summary>Signed-in staff end their own sign-ins everywhere, including this one.</summary>
    [HttpPost("sign-out-everywhere"),Authorize(AuthenticationSchemes=NameKey)]
    public async Task<IActionResult> SignOutEverywhere(CancellationToken ct)
    {
        await using var c=await db.OpenConnectionAsync(ct);
        await using var tx=await c.BeginTransactionAsync(ct);
        await using var cmd=new NpgsqlCommand("SELECT member_id FROM hospitality_private.staff_device WHERE session_hash=@hash",c,tx);
        cmd.Parameters.AddWithValue("hash",Digest(Request.Headers.Authorization.ToString()[7..]));
        if(await cmd.ExecuteScalarAsync(ct) is not Guid member)return NoContent();
        cmd.Parameters.AddWithValue("member",member);
        cmd.CommandText="UPDATE hospitality_private.staff_device SET session_hash=NULL,expires_at=NULL WHERE member_id=@member";
        await cmd.ExecuteNonQueryAsync(ct);
        await SignInLog.AddAsync(c,tx,member,"signed_out_everywhere","account",DeviceLabel(HttpContext?.Request.Headers.UserAgent.ToString()),null,ct);
        await tx.CommitAsync(ct);
        return NoContent();
    }

    [HttpPost("logout"),Authorize(AuthenticationSchemes=NameKey)]
    public async Task<IActionResult> Logout(CancellationToken ct)
    {
        await using var c=await db.OpenConnectionAsync(ct);
        await using var cmd=new NpgsqlCommand("UPDATE hospitality_private.staff_device SET session_hash=NULL,expires_at=NULL WHERE session_hash=@hash",c);
        cmd.Parameters.AddWithValue("hash",Digest(Request.Headers.Authorization.ToString()[7..]));
        await cmd.ExecuteNonQueryAsync(ct);
        return NoContent();
    }
}
