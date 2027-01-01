namespace HospitalityOS.Application.Abstractions.Audit;

/// <summary>Something in the log that no longer matches its seal.</summary>
/// <param name="Kind">entry_changed, entry_removed, seal_broken, seal_missing or copy_differs.</param>
/// <param name="EntryId">The entry, when it is one entry.</param>
/// <param name="At">When the entry was sealed; for a removed entry, the latest it can have been made.</param>
/// <param name="Action">What the entry says now. Null when it is gone.</param>
public sealed record AuditProblem(string Kind, long? EntryId, long Seal, DateTimeOffset? At, string? Action, string? TenantName);

/// <param name="Problems">The first 50.</param>
/// <param name="CopiesOn">Whether a copy outside the database is set up.</param>
/// <param name="CopiesRead">False when it is set up but could not be read.</param>
/// <param name="NewestCopy">Day of the newest copy that was compared.</param>
public sealed record AuditCheck(
    DateTimeOffset CheckedAt, long Entries, long Seals, int ProblemCount, IReadOnlyList<AuditProblem> Problems,
    bool CopiesOn, bool CopiesRead, DateOnly? NewestCopy);

/// <param name="Chain">The restaurant, or all zeros for entries that belong to none.</param>
public sealed record SealMark(Guid Chain, long Number, string Hash);

/// <summary>Finds what was altered in the log, even by someone who could take the database's locks off.</summary>
public interface IAuditSeals
{
    /// <summary>Seals new entries. Does nothing until the database script has been run.</summary>
    Task SealAsync(CancellationToken ct = default);

    /// <summary>Saves today's newest seals outside the database, once a day. Does nothing when no place is set up.</summary>
    Task CopyTodayAsync(CancellationToken ct = default);

    /// <summary>Compares every entry with its seal and the seals with their copies, and records in the log that it did.</summary>
    /// <param name="scope">A restaurant's own scope, or the Super Admin's.</param>
    /// <param name="tenantId">One restaurant, chosen by the Super Admin. Null checks everything.</param>
    Task<AuditCheck> CheckAsync(AuditScope scope, Guid? tenantId, Guid actorId, CancellationToken ct = default);
}

/// <summary>A place outside the database where nobody, this app included, can alter what was saved.</summary>
public interface ISealCopies
{
    bool IsOn { get; }

    Task<bool> HasAsync(DateOnly day, CancellationToken ct = default);

    Task SaveAsync(DateOnly day, IReadOnlyList<SealMark> seals, CancellationToken ct = default);

    /// <summary>The newest 30 days and the first day kept of each month, each as it was first saved.</summary>
    Task<IReadOnlyDictionary<DateOnly, IReadOnlyList<SealMark>>> ReadAsync(CancellationToken ct = default);
}
