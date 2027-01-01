using System.Text.Json;

namespace HospitalityOS.Application.Abstractions.Audit;

/// <summary>Which entries a reader may see. A null tenant is the Super Admin, who sees every restaurant.</summary>
/// <param name="OutletIds">Null for the whole restaurant. Otherwise only these outlets, and nothing that belongs to no outlet.</param>
public sealed record AuditScope(Guid? TenantId, IReadOnlyList<Guid>? OutletIds = null)
{
    public static readonly AuditScope Platform = new((Guid?)null);
}

/// <param name="From">First day, in India time.</param>
/// <param name="To">Last day, in India time.</param>
/// <param name="TenantId">One restaurant. Only used by the Super Admin; a restaurant's own scope always wins.</param>
/// <param name="PersonId">Entries this person made, or that were about them.</param>
public sealed record AuditQuery(
    DateOnly From, DateOnly To, Guid? TenantId, Guid? OutletId, Guid? PersonId, string? Category, string? Search,
    string? Cursor, int Limit);

public sealed record AuditEntry(
    long Id, DateTimeOffset At, string Category, string Action,
    Guid? TenantId, string? TenantName, Guid? OutletId, string? OutletName,
    string ActorKind, Guid? ActorId, string? ActorName, string? ActorRole,
    Guid? SubjectId, string? SubjectName,
    JsonElement Details, string? Reason, string? Device, bool Imported);

/// <param name="Next">Pass back as the cursor for older entries. Null when there are none.</param>
public sealed record AuditPage(IReadOnlyList<AuditEntry> Entries, string? Next);

public sealed record AuditOption(Guid Id, string Name);

public sealed record AuditFilterOptions(
    IReadOnlyList<AuditOption> Restaurants, IReadOnlyList<AuditOption> Outlets, IReadOnlyList<AuditOption> People);

/// <summary>How often one person cancelled, discounted, corrected or reprinted. A repeat matters more than any single one.</summary>
/// <param name="Corrections">Refunds, voids and free items they asked for.</param>
public sealed record AuditPersonCount(
    Guid Id, string Name, long Cancelled, long Discounts, long DiscountMinor, long Corrections, long CorrectionMinor, long Reprints);

public interface IAuditLogRepository
{
    /// <summary>Null when this person may not read the restaurant's log, or not download it.</summary>
    /// <param name="toExport">Only what they may also download.</param>
    Task<AuditScope?> RestaurantScopeAsync(Guid tenantId, Guid userId, bool toExport = false, CancellationToken ct = default);

    Task<AuditPage> SearchAsync(AuditScope scope, AuditQuery query, CancellationToken ct = default);

    /// <summary>The people behind cancellations, discounts, corrections and reprints, most first. At most 50.</summary>
    Task<IReadOnlyList<AuditPersonCount>> PeopleAsync(AuditScope scope, AuditQuery query, CancellationToken ct = default);

    /// <param name="tenantId">The restaurant the Super Admin has chosen, if any.</param>
    Task<AuditFilterOptions> FilterOptionsAsync(AuditScope scope, Guid? tenantId, CancellationToken ct = default);

    /// <summary>Records that a Super Admin read the log, once an hour for each restaurant.</summary>
    Task RecordLogViewedAsync(Guid actorId, Guid? tenantId, CancellationToken ct = default);

    /// <summary>Records that someone downloaded the log, with the days and the number of entries.</summary>
    Task RecordLogExportedAsync(AuditScope scope, Guid actorId, AuditQuery query, int rows, CancellationToken ct = default);

    /// <summary>Records that someone opened a customer's profile, once in ten minutes for each customer.</summary>
    Task RecordCustomerViewedAsync(Guid tenantId, Guid outletId, Guid actorId, Guid customerId, CancellationToken ct = default);

    /// <summary>Records that an issued bill was printed again. Only the app knows; printing changes nothing in the database.</summary>
    Task RecordBillReprintedAsync(Guid tenantId, Guid outletId, Guid actorId, Guid billId, CancellationToken ct = default);

    /// <summary>
    /// Records a Super Admin's sign-in event. They may belong to no restaurant, so the restaurants' sign-in history
    /// misses them. Does nothing for anyone else.
    /// </summary>
    /// <param name="sessionId">Makes one sign-in one entry, however often the app reports it.</param>
    Task RecordSuperAdminSignInAsync(
        Guid userId, string kind, string method, string? device, string? sessionId = null, CancellationToken ct = default);

    /// <summary>
    /// Records a wrong email password. The sign-in service checks it, so only the app can report it; the entry says so.
    /// Unknown emails are ignored, and each person gets at most ten an hour.
    /// </summary>
    Task RecordFailedPasswordAsync(string email, string? device, CancellationToken ct = default);
}
