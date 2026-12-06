using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Abstractions.Menu;
using HospitalityOS.Domain.Constants;

namespace HospitalityOS.Api.Realtime;

public sealed class LiveTableSubscriptionAccess(ITenantMembershipService membership, IMenuService menu)
{
    public async Task<bool> CanSubscribeAsync(Guid user, Guid tenant, Guid outlet, CancellationToken ct)
    {
        if(user==Guid.Empty || tenant==Guid.Empty || outlet==Guid.Empty) return false;
        var member=await membership.GetMembershipAsync(user,tenant,ct);
        if(member is null || member.TenantId!=tenant || member.Role!=AppRoles.Owner) return false;
        var outlets=await menu.GetOutletsAsync(tenant,ct);
        return outlets.Any(o=>o.Id==outlet && o.TenantId==tenant && o.IsActive);
    }
}
