namespace HospitalityOS.Application.Billing;

public sealed record CorrectionRecord(
    Guid Id, Guid BillId, string Kind, string Status, string Reason, long AmountMinor,
    Guid? OrderItemId, Guid? PaymentId, Guid RequestedBy, Guid? ApprovedBy, Guid OperationId);

public sealed record CorrectionResult(int StatusCode, CorrectionRecord? Record = null, IReadOnlyList<CorrectionRecord>? Records = null, string? Error = null);

public interface IFinancialCorrectionRepository
{
    Task<CorrectionResult> ListAsync(Guid tenant, Guid outlet, Guid actor, Guid billId, CancellationToken ct);
    Task<CorrectionResult> RequestAsync(Guid tenant, Guid outlet, Guid actor, Guid billId, string kind, string reason, long amountMinor, Guid? orderItemId, Guid? paymentId, Guid operationId, CancellationToken ct);
    Task<CorrectionResult> ApproveAsync(Guid tenant, Guid outlet, Guid actor, Guid correctionId, CancellationToken ct);
}

public sealed record PrintJobRecord(Guid Id, Guid TicketId, string Status, int Attempt, Guid OperationId);
public sealed record PrintJobResult(int StatusCode, PrintJobRecord? Job = null, string? Error = null);

/// <summary>One printed line of a kitchen slip.</summary>
public sealed record SlipLine(int Quantity, string Name, string? Variant, string? Notes, IReadOnlyList<string> Modifiers);
/// <summary>A kitchen slip waiting to be printed: what the print station needs to put on paper.</summary>
public sealed record PrintSlip(Guid JobId, string Kind, int Attempt, Guid TicketId, int KotNumber, string StationName, string Tables,
    DateTimeOffset CreatedAt, IReadOnlyList<SlipLine> Lines, string? WaiterName = null, bool GuestQr = false);
public sealed record PrintQueueResult(int StatusCode, IReadOnlyList<PrintSlip>? Slips = null, string? Error = null);

public interface IKotPrintRepository
{
    /// <summary>The slips still waiting to be printed for this outlet, oldest first. Kind is kot or cancelled.</summary>
    Task<PrintQueueResult> QueueAsync(Guid tenant, Guid outlet, Guid actor, int limit, CancellationToken ct);
    Task<PrintJobResult> PrintAsync(Guid tenant, Guid outlet, Guid actor, Guid ticketId, Guid operationId, string outcome, CancellationToken ct);
    Task<PrintJobResult> RetryAsync(Guid tenant, Guid outlet, Guid actor, Guid jobId, string outcome, CancellationToken ct);
}

public sealed record ShiftCloseResult(int StatusCode, ShiftCloseReport? Report = null, string? Error = null, string? ErrorCode = null);

public interface IShiftCloseRepository
{
    Task<ShiftCloseResult> ReadAsync(Guid tenant, Guid outlet, Guid actor, DateOnly businessDate, long? cashCountedMinor, CancellationToken ct);
}
