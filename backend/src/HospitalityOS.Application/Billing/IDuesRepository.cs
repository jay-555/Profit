namespace HospitalityOS.Application.Billing;

/// <summary>One bill left (partly) owing by a customer, and how much of it has been collected since.</summary>
public sealed record DueEntry(Guid PaymentId, Guid BillId, string? BillNumber, Guid CustomerId, string? CustomerName,
    string? CustomerPhone, long DueMinor, long CollectedMinor, long OutstandingMinor, DateTimeOffset RecordedAt);

/// <summary>Cash received against one due. OperationId makes a retry return the same collection.</summary>
public sealed record DueCollectRequest(Guid OperationId, long AmountMinor, long CashTenderedMinor)
{
    public bool Valid => OperationId != Guid.Empty && AmountMinor is > 0 and <= BillingCalculator.MaximumMinor
        && CashTenderedMinor >= AmountMinor && CashTenderedMinor <= BillingCalculator.MaximumMinor;
}

public sealed record DueCollection(Guid Id, Guid PaymentId, Guid OperationId, long AmountMinor, long CashTenderedMinor,
    long ChangeMinor, long OutstandingMinor, Guid CollectedBy, DateTimeOffset CollectedAt);

public sealed record DueList(IReadOnlyList<DueEntry> Dues, long OutstandingMinor);

public interface IDuesRepository
{
    /// <summary>Dues of the outlet, newest first. Cleared dues only when asked.</summary>
    Task<BillingResult<DueList>> ListAsync(BillingScope scope, bool includeCleared, CancellationToken ct);
    /// <summary>Records cash against one due; never more than is still owed.</summary>
    Task<BillingResult<DueCollection>> CollectAsync(BillingScope scope, Guid paymentId, DueCollectRequest request, CancellationToken ct);
}
