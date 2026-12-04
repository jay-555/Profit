using HospitalityOS.Application.Abstractions.Tenancy;

namespace HospitalityOS.Application.Services;

public sealed class TenantContext : ITenantContext
{
    public Guid? TenantId { get; private set; }
    public string? TenantName { get; private set; }
    public string? TenantSlug { get; private set; }
    public string? MembershipRole { get; private set; }
    public bool HasTenant => TenantId.HasValue;

    public void SetTenant(Guid tenantId, string tenantName, string tenantSlug, string membershipRole)
    {
        TenantId = tenantId;
        TenantName = tenantName;
        TenantSlug = tenantSlug;
        MembershipRole = membershipRole;
    }
}
