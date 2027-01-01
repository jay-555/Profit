using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Employees;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Npgsql;

namespace HospitalityOS.Api.Controllers;

[ApiController]
[Authorize(Policy=PolicyNames.RequireTenant)]
[RequirePermission(Permissions.MembersManage)]
[Route("api/tenants/current/members/invitations")]
[HospitalityOS.Api.Authorization.RequiresSecondStep]
public sealed class EmployeeInvitationsController(ITenantContext tenant,ICurrentUserService user,EmployeeInvitationService service,EmployeeInvitationDeliveryService delivery,IConfiguration config,ITenantRoleRepository roles,IEmployeeInvitationLifecycleRepository lifecycle):ControllerBase
{
    [HttpGet("options")]
    public async Task<IActionResult> Options(CancellationToken ct)
    {
        if(!user.IsAuthenticated || user.UserId is not Guid)return Unauthorized();
        if(tenant.TenantId is not Guid id)return BadRequest();
        var enabled=config.GetValue<bool>("EmployeeInvitations:IntentEnabled");
        var grants=tenant.EffectivePermissions??Array.Empty<string>();
        var available=enabled ? (await roles.ListAsync(id,ct))
            .Where(r=>r.Key!=AppRoles.Owner && r.PermissionKeys.All(grants.Contains))
            .Select(r=>new {id=r.Id,key=r.Key,label=r.Label}).ToArray() : [];
        return Ok(new {intentEnabled=enabled,deliveryEnabled=enabled && config.GetValue<bool>("EmployeeInvitations:DeliveryEnabled"),roles=available});
    }

    [HttpPost]
    public async Task<IActionResult> Create(CreateEmployeeInvitation input,CancellationToken ct)
    {
        if(!user.IsAuthenticated || user.UserId is not Guid actor)return Unauthorized();
        if(tenant.TenantId is not Guid id)return BadRequest();
        if(!config.GetValue<bool>("EmployeeInvitations:IntentEnabled"))
            return Problem(statusCode:503,detail:"Employee invitation preparation is not enabled.");
        try{return StatusCode(201,await service.CreateAsync(id,actor,input,ct));}
        catch(EmployeeInvitationException e){return Problem(statusCode:e.Status,detail:e.Message);}
        catch(PostgresException e) when(e.SqlState=="42P01" || e.SqlState=="3F000")
        {return Problem(statusCode:503,detail:"Employee invitation schema is not installed.");}
        catch(PostgresException e) when(e.SqlState=="23505")
        {return Problem(statusCode:409,detail:"An invitation already exists. Refresh before retrying.");}
    }

    [HttpGet]
    public async Task<IActionResult> List([FromQuery]int offset=0,[FromQuery]int limit=50,CancellationToken ct=default)
    {
        if(!user.IsAuthenticated || user.UserId is not Guid actor)return Unauthorized();
        if(tenant.TenantId is not Guid id)return BadRequest();
        if(!config.GetValue<bool>("EmployeeInvitations:IntentEnabled"))
            return Problem(statusCode:503,detail:"Employee invitation preparation is not enabled.");
        try{return Ok(await service.ListAsync(id,actor,offset,limit,ct));}
        catch(EmployeeInvitationException e){return Problem(statusCode:e.Status,detail:e.Message);}
        catch(PostgresException e) when(e.SqlState=="42P01" || e.SqlState=="3F000")
        {return Problem(statusCode:503,detail:"Employee invitation schema is not installed.");}
    }

    public sealed record SendRequest(long Version);
    [HttpPost("{id:guid}/send")]
    public async Task<IActionResult> Send(Guid id,SendRequest request,CancellationToken ct)
    {
        if(!user.IsAuthenticated || user.UserId is not Guid actor)return Unauthorized();
        if(tenant.TenantId is not Guid tenantId)return BadRequest();
        // Independent gate; do not enable until verified acceptance and SMTP setup are released.
        if(!config.GetValue<bool>("EmployeeInvitations:IntentEnabled") ||
           !config.GetValue<bool>("EmployeeInvitations:DeliveryEnabled"))
            return Problem(statusCode:503,detail:"Employee invitation delivery is not enabled.");
        try{return Ok(await delivery.SendAsync(tenantId,actor,id,request.Version,ct));}
        catch(EmployeeInvitationException e){return Problem(statusCode:e.Status,detail:e.Message);}
        catch(RoleMutationException e){return Problem(statusCode:e.Status,detail:e.Message);}
        catch(MembershipMutationConflictException){return Problem(statusCode:409,detail:"Tenant changed. Reconcile invitation status.");}
        catch(PostgresException e) when(e.SqlState=="42P01" || e.SqlState=="3F000")
        {return Problem(statusCode:503,detail:"Employee invitation schema is not installed.");}
    }

    [HttpPost("{id:guid}/cancel")]
    [HttpPost("{id:guid}/expire")]
    [HttpPost("{id:guid}/reconcile")]
    [HttpPost("{id:guid}/retry")]
    public async Task<IActionResult> Change(Guid id,SendRequest request,CancellationToken ct)
    {
        if(!user.IsAuthenticated||user.UserId is not Guid actor)return Unauthorized();
        if(tenant.TenantId is not Guid tenantId)return BadRequest();
        if(!config.GetValue<bool>("EmployeeInvitations:IntentEnabled"))return Problem(statusCode:503,detail:"Employee invitations are disabled.");
        var action=Request.Path.Value?.Split('/').LastOrDefault()??"";
        try{return Ok(await lifecycle.ChangeInvitationAsync(tenantId,actor,id,request.Version,action,ct));}
        catch(EmployeeInvitationException e){return Problem(statusCode:e.Status,detail:e.Message);}
        catch(RoleMutationException){return Problem(statusCode:409,detail:"Invitation role changed.");}
        catch(PostgresException e) when(e.SqlState=="42P01"||e.SqlState=="3F000")
        {return Problem(statusCode:503,detail:"Employee invitation schema is not installed.");}
    }

    [HttpGet("{id:guid}/history")]
    public async Task<IActionResult> History(Guid id,CancellationToken ct)
    {
        if(!user.IsAuthenticated||user.UserId is not Guid actor)return Unauthorized();
        if(tenant.TenantId is not Guid tenantId)return BadRequest();
        if(!config.GetValue<bool>("EmployeeInvitations:IntentEnabled"))return Problem(statusCode:503,detail:"Employee invitations are disabled.");
        try{return Ok(await lifecycle.InvitationHistoryAsync(tenantId,actor,id,ct));}
        catch(EmployeeInvitationException e){return Problem(statusCode:e.Status,detail:e.Message);}
        catch(PostgresException e) when(e.SqlState=="42P01"||e.SqlState=="3F000")
        {return Problem(statusCode:503,detail:"Employee invitation schema is not installed.");}
    }
}
