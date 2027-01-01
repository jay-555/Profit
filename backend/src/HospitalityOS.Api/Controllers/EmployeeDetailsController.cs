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
[Route("api/tenants/current/members/{memberId:guid}/employee-details")]
public sealed class EmployeeDetailsController(ITenantContext tenant,ICurrentUserService user,IEmployeeDetailsRepository repository,IConfiguration config):ControllerBase
{
    [HttpGet("history")]
    public async Task<IActionResult> History(Guid memberId,CancellationToken ct)
    {
        if(!user.IsAuthenticated||user.UserId is not Guid actor)return Unauthorized();
        if(tenant.TenantId is not Guid id)return BadRequest();
        if(!config.GetValue<bool>("EmployeeInvitations:IntentEnabled"))return Problem(statusCode:503,detail:"Employee history is not enabled.");
        try{return Ok(await repository.MemberHistoryAsync(id,actor,memberId,ct));}
        catch(EmployeeInvitationException e){return Problem(statusCode:e.Status,detail:e.Message);}
        catch(PostgresException e) when(e.SqlState=="42P01"||e.SqlState=="3F000"){return Problem(statusCode:503,detail:"Employee history schema is not installed.");}
    }
    [HttpGet]
    public Task<IActionResult> Get(Guid memberId,CancellationToken ct)=>Execute(memberId,null,ct);
    [HttpPut]
    public Task<IActionResult> Put(Guid memberId,UpdateEmployeeDetails input,CancellationToken ct)=>Execute(memberId,input,ct);
    private async Task<IActionResult> Execute(Guid memberId,UpdateEmployeeDetails? input,CancellationToken ct)
    {
        if(!user.IsAuthenticated||user.UserId is not Guid actor)return Unauthorized();
        if(tenant.TenantId is not Guid id)return BadRequest();
        if(!config.GetValue<bool>("EmployeeInvitations:IntentEnabled"))return Problem(statusCode:503,detail:"Employee details are not enabled.");
        try{return Ok(input is null?await repository.GetDetailsAsync(id,actor,memberId,ct):await repository.UpdateDetailsAsync(id,actor,memberId,input,ct));}
        catch(EmployeeInvitationException e){return Problem(statusCode:e.Status,detail:e.Message);}
        catch(PostgresException e) when(e.SqlState=="42P01"||e.SqlState=="3F000"){return Problem(statusCode:503,detail:"Employee details schema is not installed.");}
    }
}
