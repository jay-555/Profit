using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Abstractions.Menu;
using HospitalityOS.Domain.Constants;
using HospitalityOS.Domain.Authorization;
using HospitalityOS.Api.Authorization;
using HospitalityOS.Infrastructure.Persistence;
using Npgsql;

namespace HospitalityOS.Api.Realtime;

public sealed class LiveTableSubscriptionAccess(ITenantMembershipService membership, IMenuService menu, IStaffOutletAssignments assignments, IStaffOutletRoleService roles, IDbConnectionFactory db, IConfiguration configuration)
{
    public async Task<bool> CanSubscribeAsync(Guid user, Guid tenant, Guid outlet, CancellationToken ct, string? requiredPermission = null, string? pinSession = null)
        => Allows(await GrantsAsync(user, tenant, outlet, ct, pinSession), requiredPermission);

    /// <summary>True when <paramref name="grants"/> (from <see cref="GrantsAsync"/>) cover the permission, or any live read permission when none is named.</summary>
    public static bool Allows(IReadOnlyCollection<string>? grants, string? requiredPermission) =>
        grants is not null && (requiredPermission is not null ? grants.Contains(requiredPermission) :
            grants.Any(p => p is Permissions.TablesRead or Permissions.OrdersRead or Permissions.KotRead or Permissions.BillingRead));

    /// <summary>
    /// The permissions this user holds in the outlet for live updates, or null when they may not follow it at all
    /// (not an active member, staff session ended, not assigned, or the outlet is inactive or foreign).
    /// </summary>
    public async Task<IReadOnlyCollection<string>?> GrantsAsync(Guid user, Guid tenant, Guid outlet, CancellationToken ct, string? pinSession = null)
    {
        if(user==Guid.Empty || tenant==Guid.Empty || outlet==Guid.Empty) return null;
        var member=await membership.GetMembershipAsync(user,tenant,ct);
        if(member is null || member.TenantId!=tenant) return null;
        if (pinSession is not null)
        {
            await using var c=await db.OpenConnectionAsync(ct);
            await using var cmd=new NpgsqlCommand($"""
                SELECT 1 FROM hospitality_private.staff_device s JOIN hospitality_private.staff_pin p ON p.member_id=s.member_id
                {StaffPinHandler.Active} AND m.user_id=@user AND p.tenant_id=@tenant
                  AND s.session_hash=@session AND s.expires_at>now() AND {StaffPinHandler.LiveDevice}
                  AND NOT EXISTS (SELECT FROM hospitality_private.till k WHERE k.id=s.till_id AND k.outlet_id<>@outlet)
                """,c);
            cmd.Parameters.AddWithValue("user",user);
            cmd.Parameters.AddWithValue("tenant",tenant);
            cmd.Parameters.AddWithValue("outlet",outlet);
            cmd.Parameters.AddWithValue("tills",configuration.GetValue("SharedTill:Enabled",true));
            cmd.Parameters.AddWithValue("session",Convert.FromHexString(pinSession));
            if (await cmd.ExecuteScalarAsync(ct) is null) return null;
        }
        IReadOnlyCollection<string> grants;
        if (member.Role == AppRoles.Owner)
            grants=member.Permissions ?? RolePermissions.GetPermissionsForRole(member.Role);
        else
        {
            if (!(await assignments.AccessibleIdsAsync(tenant,user,ct)).Contains(outlet)) return null;
            var scoped=await roles.GetOutletScopedAccessAsync(tenant,user,outlet,ct);
            if (scoped is null) return null;
            grants=scoped.Permissions;
        }
        // Without any live read permission there is nothing to follow; skip the outlet lookup.
        if (!Allows(grants, null)) return null;

        var outlets=await menu.GetOutletsAsync(tenant,ct);
        return outlets.Any(o=>o.Id==outlet && o.TenantId==tenant && o.IsActive) ? grants : null;
    }
}
