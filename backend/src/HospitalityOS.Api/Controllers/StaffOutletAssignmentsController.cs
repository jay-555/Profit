using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Npgsql;
namespace HospitalityOS.Api.Controllers;
[ApiController]
[Authorize(Policy = PolicyNames.RequireTenant)]
[RequirePermission(Permissions.MembersManage)]
[Route("api/tenants/current/members/{memberId:guid}/outlets")]
public sealed class StaffOutletAssignmentsController(ITenantContext tenant, IStaffOutletAssignments assignments, ICurrentUserService user) : ControllerBase
{
    public sealed record ReplaceRequest(Guid[]? OutletIds);
    private bool IsOwner => tenant.HasTenant && string.Equals(tenant.MembershipRole, AppRoles.Owner, StringComparison.OrdinalIgnoreCase);
    [HttpGet]
    public async Task<IActionResult> Get(Guid memberId, CancellationToken ct)
    {
        if(!IsOwner) return Forbid();
        try {
            var ids=await assignments.GetAsync(tenant.TenantId!.Value,memberId,ct);
            return ids is null ? NotFound() : Ok(new { outletIds=ids });
        } catch(PostgresException ex) when(ex.SqlState=="42P01") {
            return Problem(statusCode:503,detail:"Staff assignment schema is not installed.");
        }
    }
    [HttpPut]
    public async Task<IActionResult> Replace(Guid memberId, ReplaceRequest request, CancellationToken ct)
    {
        if(!IsOwner) return Forbid();
        if(!user.IsAuthenticated || user.UserId is not Guid actorId) return Unauthorized();
        var ids=request.OutletIds;
        if(ids is null || ids.Length>200 || ids.Contains(Guid.Empty) || ids.Distinct().Count()!=ids.Length)
            return Problem(statusCode:400,detail:"Provide up to 200 distinct outlet IDs.");
        try {
            if(!await assignments.ReplaceAsync(tenant.TenantId!.Value,actorId,memberId,ids,ct))
                return Problem(statusCode:400,detail:"Invalid member or outlet assignment.");
            return Ok(new { outletIds=ids });
        } catch(MembershipMutationConflictException) {
            return Problem(statusCode:409,detail:"Membership changed. Refresh and retry.");
        } catch(PostgresException ex) when(ex.SqlState=="42P01") {
            return Problem(statusCode:503,detail:"Staff assignment schema is not installed.");
        }
    }
}
