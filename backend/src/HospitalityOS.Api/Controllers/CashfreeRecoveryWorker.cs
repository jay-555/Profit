using HospitalityOS.Application.Billing;
using HospitalityOS.Infrastructure.Persistence;
using Npgsql;

namespace HospitalityOS.Api.Controllers;

public sealed class CashfreeRecoveryWorker(IServiceScopeFactory scopes,ILogger<CashfreeRecoveryWorker> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(15));
        var ready=false;
        while (await timer.WaitForNextTickAsync(ct))
        {
            await using var scope=scopes.CreateAsyncScope();
            var gateway=scope.ServiceProvider.GetRequiredService<CashfreeGateway>();
            if (!gateway.Enabled) return;
            try
            {
                if (!ready && !await gateway.StorageReadyAsync(ct)) return;
                ready=true;
                var notifier=scope.ServiceProvider.GetRequiredService<Realtime.LiveTableNotifier>();
                foreach (var (s,item) in await ClaimAsync(gateway,ct))
                {
                    try
                    {
                        if (await gateway.ReconcileAsync(s,item,ct))
                            await notifier.BillingAfterCommitAsync(s.TenantId,s.OutletId);
                    }
                    catch (Exception) when (!ct.IsCancellationRequested)
                    {
                        log.LogWarning("Cashfree verification deferred for {Attempt}",item.Id);
                    }
                }
                await RecoverRefundAsync(gateway,notifier,ct);
            }
            catch(Exception) when (!ct.IsCancellationRequested)
            {
                log.LogWarning("Cashfree recovery deferred. Check sandbox access and payment storage.");
            }
        }
    }

    private static async Task<List<(BillingScope,PaymentAttempt)>> ClaimAsync(CashfreeGateway gateway,CancellationToken ct)
    {
        await using var db=gateway.Database();
        await db.OpenAsync(ct);
        // A session is never returned to checkout before the order binding has committed.
        await using var expire=new NpgsqlCommand("""
            UPDATE public.restaurant_payment_attempts a SET status='rejected',resolved_at=now(),reference='unbound'
            FROM public.payment_connections m WHERE m.id=a.connection_id AND m.mode='cashfree_sandbox'
              AND a.status='creating' AND a.provider_order IS NULL AND a.created_at<now()-interval '10 minutes'
            """,db);
        await expire.ExecuteNonQueryAsync(ct);
        await using var lease=new NpgsqlCommand("""
            WITH due AS (
              SELECT a.id FROM public.restaurant_payment_attempts a
              JOIN public.payment_connections m ON m.id=a.connection_id AND m.tenant_id=a.tenant_id
              WHERE m.mode='cashfree_sandbox' AND m.active AND a.next_check<=now()
                AND (a.status='pending' OR (a.status='creating' AND a.created_at<now()-interval '45 seconds'))
              ORDER BY a.next_check LIMIT 5 FOR UPDATE OF a SKIP LOCKED
            )
            UPDATE public.restaurant_payment_attempts a SET next_check=now()+interval '90 seconds'
            FROM due WHERE a.id=due.id
            RETURNING a.tenant_id,a.outlet_id,a.id,a.bill_id,a.actor,a.operation_id,a.method,a.amount,
                a.status,a.destination,a.connection_id,a.provider_order,a.version
            """,db);
        List<(BillingScope,PaymentAttempt)> result=[];
        await using var r=await lease.ExecuteReaderAsync(ct);
        while(await r.ReadAsync(ct))
            result.Add((new(r.GetGuid(0),r.GetGuid(1),r.GetGuid(4)),
                new(r.GetGuid(2),r.GetGuid(3),r.GetGuid(4),r.GetGuid(5),r.GetString(6),r.GetInt64(7),
                    r.GetString(8),r.GetString(9),r.GetGuid(10),r.IsDBNull(11)?null:r.GetString(11),r.GetInt64(12),"cashfree")));
        return result;
    }

    private static async Task RecoverRefundAsync(CashfreeGateway gateway,Realtime.LiveTableNotifier notifier,CancellationToken ct)
    {
        GatewayRefund refund;
        Guid outlet;
        await using var db=gateway.Database();
        await db.OpenAsync(ct);
        await using var claim=new NpgsqlCommand("""
            WITH due AS (
              SELECT r.correction_id,a.provider_order,a.provider_payment,a.connection_id
              FROM public.restaurant_payment_refunds r
              JOIN public.restaurant_bill_payments p ON p.id=r.payment_id
              JOIN public.restaurant_payment_attempts a ON a.id=p.operation_id AND a.bill_id=p.bill_id
              JOIN public.payment_connections m ON m.id=a.connection_id AND m.tenant_id=r.tenant_id
              WHERE r.state='submitted' AND r.next_check<=now() AND r.created_at<now()-interval '1 minute'
                AND m.active AND m.mode='cashfree_sandbox'
              ORDER BY r.next_check LIMIT 1 FOR UPDATE OF r SKIP LOCKED
            )
            UPDATE public.restaurant_payment_refunds r SET next_check=now()+interval '2 minutes'
            FROM due d WHERE d.correction_id=r.correction_id
            RETURNING r.correction_id,r.tenant_id,d.connection_id,d.provider_order,d.provider_payment,r.amount,r.outlet_id
            """,db);
        await using(var r=await claim.ExecuteReaderAsync(ct))
        {
            if(!await r.ReadAsync(ct)) return;
            refund=new(r.GetGuid(0),r.GetGuid(1),r.GetGuid(2),r.GetString(3),r.GetString(4),r.GetInt64(5));
            outlet=r.GetGuid(6);
        }
        await db.CloseAsync();
        var result=await gateway.RefundAsync(refund,false,ct);
        if (result.State=="submitted") return;
        await db.OpenAsync(ct);
        await using var finish=new NpgsqlCommand("""
            UPDATE public.restaurant_payment_refunds SET state=@state,reference=@reference,
              processed_at=CASE WHEN @state='processed' THEN now() END
            WHERE correction_id=@id AND state='submitted'
            """,db);
        finish.Parameters.AddWithValue("id",refund.Id);
        finish.Parameters.AddWithValue("state",result.State);
        finish.Parameters.AddWithValue("reference",NpgsqlTypes.NpgsqlDbType.Text,(object?)result.Reference??DBNull.Value);
        if (await finish.ExecuteNonQueryAsync(ct)==1)
            await notifier.BillingAfterCommitAsync(refund.Tenant,outlet);
    }
}
