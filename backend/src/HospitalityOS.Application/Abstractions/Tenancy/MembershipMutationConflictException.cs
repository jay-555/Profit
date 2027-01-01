namespace HospitalityOS.Application.Abstractions.Tenancy;

public sealed class MembershipMutationConflictException : Exception
{
    public MembershipMutationConflictException() : base("Membership changed or mutation would remove the last active owner.") { }
}
