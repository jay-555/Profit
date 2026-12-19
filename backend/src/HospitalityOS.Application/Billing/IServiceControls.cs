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

public interface IKotPrintRepository
{
    Task<PrintJobResult> PrintAsync(Guid tenant, Guid outlet, Guid actor, Guid ticketId, Guid operationId, string outcome, CancellationToken ct);
    Task<PrintJobResult> RetryAsync(Guid tenant, Guid outlet, Guid actor, Guid jobId, string outcome, CancellationToken ct);
}

public sealed record ShiftCloseResult(int StatusCode, ShiftCloseReport? Report = null, string? Error = null);

public interface IShiftCloseRepository
{
    Task<ShiftCloseResult> ReadAsync(Guid tenant, Guid outlet, Guid actor, DateOnly businessDate, long? cashCountedMinor, CancellationToken ct);
}
