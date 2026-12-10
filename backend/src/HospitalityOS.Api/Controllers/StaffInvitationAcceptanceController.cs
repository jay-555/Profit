using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Employees;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Npgsql;

namespace HospitalityOS.Api.Controllers;

[ApiController]
[Authorize]
[Route("api/staff/invitations")]
public sealed class StaffInvitationAcceptanceController(ICurrentUserService user,IEmployeeInvitationAcceptanceRepository repository,IConfiguration config):ControllerBase
{
    private bool Enabled=>config.GetValue<bool>("EmployeeInvitations:IntentEnabled")&&config.GetValue<bool>("EmployeeInvitations:AcceptanceEnabled");
    [HttpGet("{id:guid}")]
    public async Task<IActionResult> Review(Guid id,CancellationToken ct)
    {
        if(!user.IsAuthenticated||user.UserId is not Guid actor)return Unauthorized();
        if(!Enabled)return Problem(statusCode:503,detail:"Employee invitation acceptance is not enabled.");
        try{return Ok(await repository.ReviewAsync(id,actor,ct));}
        catch(EmployeeInvitationException e){return Problem(statusCode:e.Status,detail:e.Message);}
        catch(PostgresException e) when(e.SqlState=="42P01"||e.SqlState=="3F000")
        {return Problem(statusCode:503,detail:"Employee invitation schema is not installed.");}
    }
    public sealed record AcceptRequest(long Version);
    [HttpPost("{id:guid}/accept")]
    public async Task<IActionResult> Accept(Guid id,AcceptRequest request,CancellationToken ct)
    {
        if(!user.IsAuthenticated||user.UserId is not Guid actor)return Unauthorized();
        if(!Enabled)return Problem(statusCode:503,detail:"Employee invitation acceptance is not enabled.");
        try{return Ok(await repository.AcceptAsync(id,actor,request.Version,ct));}
        catch(EmployeeInvitationException e){return Problem(statusCode:e.Status,detail:e.Message);}
        catch(RoleMutationException){return Problem(statusCode:409,detail:"Invitation authority changed. Contact your administrator.");}
        catch(MembershipMutationConflictException){return Problem(statusCode:409,detail:"Restaurant access changed.");}
        catch(PostgresException e) when(e.SqlState=="42P01"||e.SqlState=="3F000")
        {return Problem(statusCode:503,detail:"Employee invitation schema is not installed.");}
        catch(PostgresException e) when(e.SqlState=="23505"||e.SqlState=="23514")
        {return Problem(statusCode:409,detail:"Invitation changed or expired. Refresh before retrying.");}
    }
}
