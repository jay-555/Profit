using System.Data;
using System.Text.Json;
using HospitalityOS.Application.Billing;
using HospitalityOS.Domain.Constants;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed partial class BillingRepository : ISessionSettlementRepository
{
    public Task<BillingResult<SessionSettlement>> SettleAsync(BillingScope scope, Guid sessionId,
        SessionSettlementRequest input, CancellationToken ct)
    {
        if (sessionId == Guid.Empty || input.BillId == Guid.Empty || input.OperationId == Guid.Empty ||
            input.ExpectedBillVersion <= 0)
            return Task.FromResult(new BillingResult<SessionSettlement>(BillingOutcome.Invalid));

        return WithRequestScope<SessionSettlement>(scope,
            [Permissions.BillingRead, Permissions.BillingCheckout, Permissions.PaymentsCollect, Permissions.BillingSettle],
            IsolationLevel.ReadCommitted, async tx =>
        {
            await LiveDiningRepository.LockOutlet(tx.Connection!, tx, scope.TenantId, scope.OutletId, scope.ActorId, ct);
            await using var cmd = ScopedCommand(tx, scope, """
                SELECT settled_at,orders::text FROM public.settle_session(
                    @tenant,@outlet,@session,@bill,@expected,@actor,@operation)
                WHERE session_id IS NOT NULL
                """);
            cmd.Parameters.AddWithValue("session", sessionId);
            cmd.Parameters.AddWithValue("bill", input.BillId);
            cmd.Parameters.AddWithValue("expected", input.ExpectedBillVersion);
            cmd.Parameters.AddWithValue("actor", scope.ActorId);
            cmd.Parameters.AddWithValue("operation", input.OperationId);
            await using var reader = await cmd.ExecuteReaderAsync(ct);
            if (!await reader.ReadAsync(ct))
                return new(BillingOutcome.Conflict, ErrorCode: "settlement_not_verified");
            var orders = JsonSerializer.Deserialize<CoveredOrder[]>(reader.GetString(1));
            if (orders is not { Length: > 0 }) return new(BillingOutcome.Unavailable);
            return new(BillingOutcome.Success, new(sessionId, input.BillId, input.ExpectedBillVersion,
                input.OperationId, scope.ActorId, reader.GetFieldValue<DateTimeOffset>(0), orders));
        }, ct);
    }
}
