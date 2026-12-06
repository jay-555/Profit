namespace HospitalityOS.Domain.Entities;

// Persisted names are explicitly mapped by the future repository, not enum ordinals.
public enum DiningTableStatus { Available, Occupied, Cleaning }
public sealed class LiveDiningTable
{
    public Guid TableId { get; init; }
    public Guid TenantId { get; init; }
    public Guid OutletId { get; init; }
    public DiningTableStatus Status { get; init; }
    public long Version { get; init; }
    public DateTimeOffset UpdatedAt { get; init; }
}
public sealed class DiningSession
{
    public Guid Id { get; init; }
    public Guid TenantId { get; init; }
    public Guid OutletId { get; init; }
    public Guid TableId { get; init; }
    public int GuestCount { get; init; }
    public DateTimeOffset OpenedAt { get; init; }
    public DateTimeOffset? ClosedAt { get; init; }
    public Guid OpenedBy { get; init; }
    public Guid? ClosedBy { get; init; }
}
