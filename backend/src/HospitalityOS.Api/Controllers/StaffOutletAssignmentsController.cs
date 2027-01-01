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
[HospitalityOS.Api.Authorization.RequiresSecondStep]
public sealed class StaffOutletAssignmentsController(
    ITenantContext tenant,
    IStaffOutletAssignments assignments,
    ICurrentUserService user,
    IStaffOutletRoleService? outletRoles = null) : ControllerBase
{
    public sealed record AssignmentRequestItem(Guid OutletId, string? RoleKey);
    public sealed record ReplaceRequest(Guid[]? OutletIds, AssignmentRequestItem[]? Assignments = null);

    private bool IsOwner =>
        tenant.HasTenant && string.Equals(tenant.MembershipRole, AppRoles.Owner, StringComparison.OrdinalIgnoreCase);

    [HttpGet]
    public async Task<IActionResult> Get(Guid memberId, CancellationToken ct)
    {
        if (!IsOwner) return Forbid();
        try
        {
            if (outletRoles is not null)
            {
                var items = await outletRoles.GetMemberOutletAssignmentsAsync(tenant.TenantId!.Value, memberId, ct);
                if (items is null) return NotFound();
                return Ok(new
                {
                    outletIds = items.Select(x => x.OutletId).ToArray(),
                    assignments = items
                });
            }

            var ids = await assignments.GetAsync(tenant.TenantId!.Value, memberId, ct);
            return ids is null ? NotFound() : Ok(new
            {
                outletIds = ids,
                assignments = ids.Select(id => new OutletRoleAssignmentDto(id, null)).ToArray()
            });
        }
        catch (PostgresException ex) when (ex.SqlState == "42P01")
        {
            return Problem(statusCode: 503, detail: "Staff assignment schema is not installed.");
        }
    }

    [HttpPut]
    public async Task<IActionResult> Replace(Guid memberId, ReplaceRequest request, CancellationToken ct)
    {
        if (!IsOwner) return Forbid();
        if (!user.IsAuthenticated || user.UserId is not Guid actorId) return Unauthorized();

        IReadOnlyList<OutletRoleAssignmentDto> normalized;
        if (request.Assignments is not null)
        {
            if (request.Assignments.Length > 200 ||
                request.Assignments.Any(a => a is null || a.OutletId == Guid.Empty) ||
                request.Assignments.Select(a => a.OutletId).Distinct().Count() != request.Assignments.Length)
            {
                return Problem(statusCode: 400, detail: "Provide up to 200 distinct outlet assignments.");
            }

            normalized = request.Assignments
                .Select(a => new OutletRoleAssignmentDto(
                    a.OutletId,
                    string.IsNullOrWhiteSpace(a.RoleKey) ? null : a.RoleKey.Trim().ToLowerInvariant()))
                .ToArray();
        }
        else
        {
            var ids = request.OutletIds;
            if (ids is null || ids.Length > 200 || ids.Contains(Guid.Empty) || ids.Distinct().Count() != ids.Length)
                return Problem(statusCode: 400, detail: "Provide up to 200 distinct outlet IDs.");

            normalized = ids.Select(id => new OutletRoleAssignmentDto(id, null)).ToArray();
        }

        if (normalized.Any(a => a.RoleKey == AppRoles.Owner))
            return Problem(statusCode: 400, detail: "Owner role cannot be assigned at outlet level.");

        try
        {
            var ok = outletRoles is not null
                ? await outletRoles.ReplaceMemberOutletAssignmentsAsync(tenant.TenantId!.Value, actorId, memberId, normalized, ct)
                : await assignments.ReplaceAsync(tenant.TenantId!.Value, actorId, memberId, normalized.Select(x => x.OutletId).ToArray(), ct);

            if (!ok) return Problem(statusCode: 400, detail: "Invalid member, role, or outlet assignment.");

            return Ok(new
            {
                outletIds = normalized.Select(x => x.OutletId).ToArray(),
                assignments = normalized
            });
        }
        catch (RoleMutationException ex)
        {
            return Problem(statusCode: ex.Status, detail: ex.Message);
        }
        catch (MembershipMutationConflictException)
        {
            return Problem(statusCode: 409, detail: "Membership changed. Refresh and retry.");
        }
        catch (PostgresException ex) when (ex.SqlState is "42P01" or "42703")
        {
            return Problem(statusCode: 503, detail: "Staff assignment schema is not installed.");
        }
    }
}
