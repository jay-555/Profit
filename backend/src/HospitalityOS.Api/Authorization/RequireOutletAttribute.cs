namespace HospitalityOS.Api.Authorization;

/// <summary>Opt-in marker for endpoints that require a validated outlet.</summary>
[AttributeUsage(AttributeTargets.Class | AttributeTargets.Method)]
public sealed class RequireOutletAttribute : Attribute
{
    public bool AllowAssigned { get; init; }
}
