namespace HospitalityOS.Application.Abstractions.Tenancy;

/// <summary>
/// Holds the resolved tenant context for the current HTTP request.
/// </summary>
public interface ITenantContext
{
    Guid? TenantId { get; }
    string? TenantName { get; }
    string? TenantSlug { get; }
    string? MembershipRole { get; }
    bool HasTenant { get; }
    IReadOnlyCollection<string>? EffectivePermissions => null;

    void SetTenant(Guid tenantId, string tenantName, string tenantSlug, string membershipRole);
    void SetEffectivePermissions(IReadOnlyCollection<string>? permissions) { }
}
