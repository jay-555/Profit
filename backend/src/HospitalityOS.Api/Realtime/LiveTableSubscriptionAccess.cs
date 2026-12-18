using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Abstractions.Menu;
using HospitalityOS.Domain.Constants;
using HospitalityOS.Domain.Authorization;
using HospitalityOS.Api.Authorization;
using HospitalityOS.Infrastructure.Persistence;
using Npgsql;

namespace HospitalityOS.Api.Realtime;

public sealed class LiveTableSubscriptionAccess(ITenantMembershipService membership, IMenuService menu, IStaffOutletAssignments assignments, IStaffOutletRoleService roles, IDbConnectionFactory db)
{
    public async Task<bool> CanSubscribeAsync(Guid user, Guid tenant, Guid outlet, CancellationToken ct, string? requiredPermission = null, string? pinSession = null)
    {
        if(user==Guid.Empty || tenant==Guid.Empty || outlet==Guid.Empty) return false;
        var member=await membership.GetMembershipAsync(user,tenant,ct);
        if(member is null || member.TenantId!=tenant) return false;
        if (pinSession is not null)
        {
            await using var c=await db.OpenConnectionAsync(ct);
            await using var cmd=new NpgsqlCommand($"""
                SELECT 1 FROM hospitality_private.staff_pin p
                {StaffPinHandler.Active} AND m.user_id=@user AND p.tenant_id=@tenant
                  AND p.session_hash=@session AND p.expires_at>now()
                """,c);
            cmd.Parameters.AddWithValue("user",user);
            cmd.Parameters.AddWithValue("tenant",tenant);
            cmd.Parameters.AddWithValue("session",Convert.FromHexString(pinSession));
            if (await cmd.ExecuteScalarAsync(ct) is null) return false;
        }
        IReadOnlyCollection<string> grants;
        if (member.Role == AppRoles.Owner)
            grants=member.Permissions ?? RolePermissions.GetPermissionsForRole(member.Role);
        else
        {
            if (!(await assignments.AccessibleIdsAsync(tenant,user,ct)).Contains(outlet)) return false;
            var scoped=await roles.GetOutletScopedAccessAsync(tenant,user,outlet,ct);
            if (scoped is null) return false;
            grants=scoped.Permissions;
        }
        if (requiredPermission is not null ? !grants.Contains(requiredPermission) :
            !grants.Any(p => p is Permissions.TablesRead or Permissions.OrdersRead or Permissions.KotRead or Permissions.BillingRead)) return false;

        var outlets=await menu.GetOutletsAsync(tenant,ct);
        return outlets.Any(o=>o.Id==outlet && o.TenantId==tenant && o.IsActive);
    }
}
