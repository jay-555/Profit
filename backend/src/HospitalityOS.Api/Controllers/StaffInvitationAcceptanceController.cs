using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Employees;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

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
        return Ok(await repository.ReviewAsync(id,actor,ct));
    }
    public sealed record AcceptRequest(long Version);
    [HttpPost("{id:guid}/accept")]
    public async Task<IActionResult> Accept(Guid id,AcceptRequest request,CancellationToken ct)
    {
        if(!user.IsAuthenticated||user.UserId is not Guid actor)return Unauthorized();
        if(!Enabled)return Problem(statusCode:503,detail:"Employee invitation acceptance is not enabled.");
        return Ok(await repository.AcceptAsync(id,actor,request.Version,ct));
    }
}
