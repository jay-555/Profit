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
    public const string CodePattern="^[A-Za-z0-9]{2,12}$";
    /// <summary>Custom codes, plus the older generated EMP codes.</summary>
    public const string SignInCodePattern="^([A-Za-z0-9]{2,12}|[Ee][Mm][Pp][A-Fa-f0-9]{10})$";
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

    [HttpPut("{memberId:guid}/code"),Authorize(Policy=PolicyNames.RequireTenant),RequirePermission(Permissions.MembersManage)]
    public async Task<IActionResult> ChangeCode(Guid memberId,CodeChange input,CancellationToken ct)
    {
        if(tenant.TenantId is not Guid tid || actor.UserId is not Guid uid)return Forbid();
        var code=NormalizeCode(input.EmployeeCode);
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

    public sealed class Provision
    {
        [Required,RegularExpression("^[0-9]{6}$")] public string Pin {get;set;}="";
        [MaxLength(100)] public string? Name {get;set;}
        [EmailAddress,MaxLength(254)] public string? Email {get;set;}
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
    private const string Resettable="""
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

    [HttpGet,Authorize(Policy=PolicyNames.RequireTenant)]
    public async Task<IActionResult> Directory(CancellationToken ct)
    {
        if(tenant.TenantId is not Guid tid || actor.UserId is not Guid uid)return Forbid();
        if(AssignableRoles(tenant.EffectivePermissions).Length==0)return Forbid();
        await using var c=await db.OpenConnectionAsync(ct);
        await using var cmd=new NpgsqlCommand("",c);
        cmd.Parameters.AddWithValue("t",tid);
        cmd.Parameters.AddWithValue("actor",uid);
        cmd.CommandText="""
            SELECT id,hospitality_private.effective_permissions(id) FROM public.tenant_members
            WHERE tenant_id=@t AND user_id=@actor AND is_active
            """;
        Guid actorMember;
        string[] allowed;
        await using(var live=await cmd.ExecuteReaderAsync(ct))
        {
            if(!await live.ReadAsync(ct))return Forbid();
            actorMember=live.GetGuid(0);
            allowed=AssignableRoles(live.IsDBNull(1)?[]:live.GetFieldValue<string[]>(1));
        }
        if(allowed.Length==0)return Forbid();
        cmd.Parameters.AddWithValue("actorMember",actorMember);
        cmd.Parameters.AddWithValue("anyOutlet",allowed==StaffRoles);
        cmd.Parameters.AddWithValue("frontline",FrontlineRoles);
        cmd.CommandText=$"""
            SELECT p.member_id,p.employee_id,pr.full_name,p.contact_email,m.role,p.temporary,m.is_active
            FROM hospitality_private.staff_pin p JOIN public.tenant_members m ON m.id=p.member_id
            JOIN public.profiles pr ON pr.id=m.user_id WHERE p.tenant_id=@t AND {Resettable} ORDER BY pr.full_name
            """;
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
        if(claimed.Length==0)return Forbid();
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
        if(allowed.Length==0 || (input.MemberId is null && !allowed.Contains(input.Role!)))
            return Forbid();
        cmd.Parameters.AddWithValue("actorMember",actorMember);
        cmd.Parameters.AddWithValue("anyOutlet",allowed==StaffRoles);
        var chosen=input.MemberId is null && !string.IsNullOrWhiteSpace(input.EmployeeCode)?NormalizeCode(input.EmployeeCode):null;
        if(chosen is not null && allowed!=StaffRoles)
            return Problem(statusCode:403,detail:"Only an owner or admin can choose an employee code.");
        var code=Convert.ToHexString(RandomNumberGenerator.GetBytes(8));
        cmd.Parameters.AddWithValue("pair",Digest(code));
        cmd.Parameters.AddWithValue("hash",hasher.HashPassword("",input.Pin));
        if(input.MemberId is Guid member)
        {
            cmd.Parameters.AddWithValue("member",member);
            cmd.Parameters.AddWithValue("frontline",FrontlineRoles);
            cmd.CommandText=$"""
                UPDATE hospitality_private.staff_pin p SET pin_hash=@hash,pairing_hash=@pair,temporary=true,
                    pair_until=now()+interval '24 hours',session_hash=NULL,expires_at=NULL,failures=0,
                    locked_until=NULL,approval_failures=0,approval_locked_until=NULL,changed_by=@actor,changed_at=now()
                FROM public.tenant_members m WHERE m.id=p.member_id AND m.tenant_id=p.tenant_id
                    AND p.tenant_id=@t AND p.member_id=@member AND m.is_active AND m.role<>'owner' AND {Resettable}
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
            var codes=(await LockCodes(c,tx,tid,ct)).Select(x=>x.Code).ToList();
            var employee=chosen??NextCode(input.Role!,codes);
            if(codes.Contains(employee))return CodeTaken(employee);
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
            return Problem(statusCode:409,detail:"Select an active PIN account that you can manage.");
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
        [Required,RegularExpression(SignInCodePattern)] public string EmployeeId {get;set;}="";
        [Required,RegularExpression("^[0-9]{6}$")] public string Pin {get;set;}="";
        [Required,MaxLength(64)] public string Device {get;set;}="";
        /// <summary>Other pairings this browser holds. Codes repeat between restaurants and can change.</summary>
        [MaxLength(20)] public string[]? OtherDevices {get;set;}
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
            SELECT m.user_id,p.pin_hash,p.pairing_hash,p.temporary,p.member_id FROM hospitality_private.staff_pin p
            {Active} AND p.employee_id=@id AND p.pairing_hash=ANY(@devices) AND (p.locked_until IS NULL OR p.locked_until<=now())
            AND (NOT p.temporary OR p.pair_until>now()) FOR UPDATE OF p
            """,c,tx);
        // The pairing picks the person, because two restaurants may use the same code. It also means only a
        // paired browser can guess a PIN, so tries from anywhere else never lock its owner out.
        var devices=new[]{input.Device}.Concat(input.OtherDevices??[]).Where(d=>d is {Length:>0 and <=64}).ToArray();
        cmd.Parameters.AddWithValue("id",NormalizeCode(input.EmployeeId));
        cmd.Parameters.AddWithValue("devices",NpgsqlTypes.NpgsqlDbType.Array|NpgsqlTypes.NpgsqlDbType.Bytea,devices.Select(Digest).ToArray());
        Guid user,signingIn;
        string hash,matched;
        bool temporary;
        await using(var r=await cmd.ExecuteReaderAsync(ct))
        {
            if(!await r.ReadAsync(ct))return Denied();
            user=r.GetGuid(0);
            hash=r.GetString(1);
            var pairing=r.GetFieldValue<byte[]>(2);
            matched=devices.First(d=>CryptographicOperations.FixedTimeEquals(pairing,Digest(d)));
            temporary=r.GetBoolean(3);
            signingIn=r.GetGuid(4);
        }
        cmd.Parameters.AddWithValue("member",signingIn);
        if(hasher.VerifyHashedPassword("",hash,input.Pin)==PasswordVerificationResult.Failed)
        {
            cmd.CommandText="""
                UPDATE hospitality_private.staff_pin SET failures=CASE WHEN failures>=4 THEN 0 ELSE failures+1 END,
                locked_until=CASE WHEN failures>=4 THEN now()+interval '15 minutes' ELSE NULL END WHERE member_id=@member
                """;
            await cmd.ExecuteNonQueryAsync(ct);
            await tx.CommitAsync(ct);
            return Denied();
        }
        if(temporary && (input.NewPin?.Length!=6 || input.NewPin==input.Pin))
            return Problem(statusCode:400,detail:"Choose a new six-digit PIN different from the temporary PIN.");
        if(temporary && IsEasyPin(input.NewPin!))
            return Problem(statusCode:400,detail:"That PIN is too easy to guess. Avoid repeats like 111111 and runs like 123456.");
        var device=temporary?Secret():matched;
        var token="pin_"+Secret();
        cmd.Parameters.AddWithValue("pin",temporary?hasher.HashPassword("",input.NewPin!):hash);
        cmd.Parameters.AddWithValue("session",Digest(token));
        cmd.Parameters.AddWithValue("device",Digest(device));
        cmd.CommandText="""
            UPDATE hospitality_private.staff_pin SET pin_hash=@pin,temporary=false,pairing_hash=@device,
                failures=0,locked_until=NULL,session_hash=@session,expires_at=now()+interval '8 hours'
            WHERE member_id=@member
            """;
        await cmd.ExecuteNonQueryAsync(ct);
        await tx.CommitAsync(ct);
        return Ok(new {userId=user,token,device});
    }

    public sealed class PinChange
    {
        [Required,RegularExpression("^[0-9]{6}$")] public string CurrentPin {get;set;}="";
        [Required,RegularExpression("^[0-9]{6}$")] public string NewPin {get;set;}="";
    }

    /// <summary>Signed-in staff change their own PIN. The session and the paired browser stay.</summary>
    [HttpPost("my-pin"),Authorize(AuthenticationSchemes=NameKey),EnableRateLimiting("pin")]
    public async Task<IActionResult> ChangeMyPin(PinChange input,CancellationToken ct)
    {
        await using var c=await db.OpenConnectionAsync(ct);
        await using var tx=await c.BeginTransactionAsync(ct);
        await using var cmd=new NpgsqlCommand("""
            SELECT p.member_id,p.tenant_id,m.user_id,p.pin_hash,COALESCE(p.locked_until>now(),false)
            FROM hospitality_private.staff_pin p JOIN public.tenant_members m ON m.id=p.member_id
            WHERE p.session_hash=@hash FOR UPDATE OF p
            """,c,tx);
        cmd.Parameters.AddWithValue("hash",Digest(Request.Headers.Authorization.ToString()[7..]));
        Guid member,tenantId,user;
        string hash;
        bool locked;
        await using(var r=await cmd.ExecuteReaderAsync(ct))
        {
            if(!await r.ReadAsync(ct))return Problem(statusCode:409,detail:"Sign in again, then change your PIN.");
            member=r.GetGuid(0);tenantId=r.GetGuid(1);user=r.GetGuid(2);hash=r.GetString(3);locked=r.GetBoolean(4);
        }
        if(locked)return Problem(statusCode:400,detail:"Too many wrong tries. Wait 15 minutes, then try again.");
        cmd.Parameters.AddWithValue("member",member);
        if(hasher.VerifyHashedPassword("",hash,input.CurrentPin)==PasswordVerificationResult.Failed)
        {
            cmd.CommandText="""
                UPDATE hospitality_private.staff_pin SET failures=CASE WHEN failures>=4 THEN 0 ELSE failures+1 END,
                locked_until=CASE WHEN failures>=4 THEN now()+interval '15 minutes' ELSE NULL END WHERE member_id=@member
                """;
            await cmd.ExecuteNonQueryAsync(ct);
            await tx.CommitAsync(ct);
            return Problem(statusCode:400,detail:"That isn't your current PIN.");
        }
        if(input.NewPin==input.CurrentPin)return Problem(statusCode:400,detail:"Choose a PIN different from your current one.");
        if(IsEasyPin(input.NewPin))
            return Problem(statusCode:400,detail:"That PIN is too easy to guess. Avoid repeats like 111111 and runs like 123456.");
        cmd.Parameters.AddWithValue("pin",hasher.HashPassword("",input.NewPin));
        cmd.Parameters.AddWithValue("t",tenantId);
        cmd.Parameters.AddWithValue("actor",user);
        cmd.CommandText="""
            UPDATE hospitality_private.staff_pin SET pin_hash=@pin,failures=0,locked_until=NULL,
                changed_by=@actor,changed_at=now() WHERE member_id=@member;
            INSERT INTO public.tenant_role_audit(tenant_id,actor_id,action,target,details)
            VALUES(@t,@actor,'member.pin_changed',@member::text,'{}'::jsonb);
            """;
        await cmd.ExecuteNonQueryAsync(ct);
        await tx.CommitAsync(ct);
        return NoContent();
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
