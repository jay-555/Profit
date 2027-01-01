using System.Security.Cryptography;

namespace HospitalityOS.Application.Abstractions.Tenancy;

/// <summary>The active QR code of one table. The token goes in the guest link and names nothing by itself.</summary>
public sealed record TableQrCode(Guid TableId, string Token, DateTimeOffset CreatedAt);

/// <summary>Available is false until the database has the QR ordering tables.</summary>
public sealed record TableQrSetup(bool Available, bool Enabled, IReadOnlyList<TableQrCode> Codes);

public enum TableQrWriteResult { Saved, UnknownTable, OutletMissing, NotSetUp }

public interface ITableQrRepository
{
    Task<TableQrSetup> GetAsync(Guid tenantId, Guid outletId, CancellationToken ct);
    Task<TableQrWriteResult> SetEnabledAsync(Guid tenantId, Guid outletId, Guid userId, bool enabled, CancellationToken ct);

    /// <summary>Gives every table that has no active code a new one. Existing codes are left alone, so printed codes keep working.</summary>
    Task<TableQrWriteResult> CreateMissingCodesAsync(Guid tenantId, Guid outletId, Guid userId, CancellationToken ct);

    /// <summary>Stops the table's current code and gives it a new one.</summary>
    Task<TableQrWriteResult> ReplaceCodeAsync(Guid tenantId, Guid outletId, Guid tableId, Guid userId, CancellationToken ct);
}

public static class TableQrToken
{
    /// <summary>128 random bits as 22 characters that are safe in a web address.</summary>
    public static string New() =>
        Convert.ToBase64String(RandomNumberGenerator.GetBytes(16)).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    public static bool Valid(string? token) =>
        token is { Length: 22 } && token.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_');
}
