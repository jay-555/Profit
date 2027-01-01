namespace HospitalityOS.Domain.Entities;

public sealed class DiningSessionTableAssignment
{
    public Guid Id { get; init; }
    public Guid SessionId { get; init; }
    public Guid TableId { get; init; }
    public Guid TenantId { get; init; }
    public Guid OutletId { get; init; }
    public DateTimeOffset AssignedAt { get; init; }
    public Guid AssignedBy { get; init; }
    public DateTimeOffset? ReleasedAt { get; init; }
    public Guid? ReleasedBy { get; init; }
    public bool IsActive => ReleasedAt is null;
}
