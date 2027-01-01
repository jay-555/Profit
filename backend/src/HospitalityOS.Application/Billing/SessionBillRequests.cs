namespace HospitalityOS.Application.Billing;

public sealed record RequestSessionBill(Guid OperationId, string ExpectedRevision);
public sealed record BillRequestReceipt(Guid RequestId, Guid SessionId, string Revision,
    DateTimeOffset RequestedAt, string Status);
public sealed record BillQueueItem(BillRequestReceipt Request, Guid[] TableIds, string? Blocker,
    string[] TableLabels, Guid? BillId, bool Settled);
public sealed record SplitBillStatus(Guid BillId, string BillNumber, int Index, long TotalMinor, string Status, bool Settled);
public sealed record WaiterBillStatus(Guid SessionId, string Status, string? Revision, Guid? BillId = null,
    IReadOnlyList<SplitBillStatus>? SplitBills = null, bool CanUndoSplit = false, string? SplitKind = null,
    // A dine-in table whose food is not all served: the bill can be printed, but not settled yet.
    bool ServeFirst = false,
    // True once the free bill update is in the database.
    bool FreeBills = false);
public sealed record BillQueuePage(IReadOnlyList<BillQueueItem> Items, int Offset, int Limit);

public interface ISessionBillRequests
{
    Task<BillingResult<BillRequestReceipt>> RequestAsync(BillingScope scope, Guid sessionId,
        RequestSessionBill request, CancellationToken ct);
    Task<BillingResult<WaiterBillStatus>> StatusAsync(BillingScope scope, Guid sessionId, CancellationToken ct);
    /// <summary>Same as the waiter's request, but for staff who hold billing rights instead of the reserved waiter rights.</summary>
    Task<BillingResult<BillRequestReceipt>> CashierRequestAsync(BillingScope scope, Guid sessionId, RequestSessionBill request, CancellationToken ct);
    Task<BillingResult<WaiterBillStatus>> CashierStatusAsync(BillingScope scope, Guid sessionId, CancellationToken ct);
    Task<BillingResult<SessionEstimate>> CashierEstimateAsync(BillingScope scope, Guid sessionId, CancellationToken ct);
    Task<BillingResult<BillQueuePage>> QueueAsync(BillingScope scope, int offset, int limit, CancellationToken ct);
    Task<BillingResult<BillQueuePage>> QueueForSessionAsync(BillingScope scope, Guid sessionId, CancellationToken ct)
        => Task.FromResult(new BillingResult<BillQueuePage>(BillingOutcome.Unavailable));
}

public static class BillRequestPolicy
{
    public static bool Valid(RequestSessionBill input) => input.OperationId != Guid.Empty
        && input.ExpectedRevision is { Length: 64 } revision && revision.All(char.IsAsciiHexDigitUpper);

    public static string State(string status, bool current, string? blocker) => status switch
    {
        "issued" => "issued",
        "pending" when current => blocker is null ? "ready" : "waiting",
        _ => "stale"
    };
}
