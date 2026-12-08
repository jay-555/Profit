using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Abstractions.Menu;
using HospitalityOS.Domain.Constants;
using HospitalityOS.Domain.Authorization;

namespace HospitalityOS.Api.Realtime;

public sealed class LiveTableSubscriptionAccess(ITenantMembershipService membership, IMenuService menu, IStaffOutletAssignments? assignments = null)
{
    public async Task<bool> CanSubscribeAsync(Guid user, Guid tenant, Guid outlet, CancellationToken ct, string? requiredPermission = null)
    {
        if(user==Guid.Empty || tenant==Guid.Empty || outlet==Guid.Empty) return false;
        var member=await membership.GetMembershipAsync(user,tenant,ct);
        if(member is null || member.TenantId!=tenant) return false;
        var grants = member.Permissions ?? RolePermissions.GetPermissionsForRole(member.Role);
        if (requiredPermission is not null ? !grants.Contains(requiredPermission) :
            !grants.Any(p => p is Permissions.TablesRead or Permissions.OrdersRead or Permissions.KotRead)) return false;
        if (member.Role != AppRoles.Owner &&
            (assignments is null || !(await assignments.AccessibleIdsAsync(tenant, user, ct)).Contains(outlet))) return false;
        var outlets=await menu.GetOutletsAsync(tenant,ct);
        return outlets.Any(o=>o.Id==outlet && o.TenantId==tenant && o.IsActive);
    }
}
