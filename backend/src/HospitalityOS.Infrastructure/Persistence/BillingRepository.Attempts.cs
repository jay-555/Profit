using System.Data;
using Microsoft.Extensions.Configuration;
using System.Text.Json;
using HospitalityOS.Application.Billing;
using HospitalityOS.Domain.Constants;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed record LegacyPolicy();
public sealed record OutletCollection(OutletPaymentPolicy Policy)
{
    public bool Available => true;
    public bool Cash => Policy.Cash;
    public bool Upi => Policy.Upi;
    public bool DebitCard => Policy.DebitCard;
    public bool CreditCard => Policy.CreditCard;
}
public sealed record PaymentAttempt(Guid Id, Guid BillId, Guid Actor, Guid OperationId, string Method,
    long AmountMinor, string Status, string Destination, Guid? ConnectionId, string? ProviderOrder, long Version, string Provider = "razorpay");

public sealed partial class BillingRepository
{
    private static readonly string[] CollectAccess = [Permissions.BillingRead, Permissions.PaymentsCollect];
    private const string AttemptColumns = "id,bill_id,actor,operation_id,method,amount,status,destination,connection_id,provider_order,version," +
        "CASE WHEN EXISTS(SELECT 1 FROM public.payment_connections pc WHERE pc.id=connection_id AND pc.mode='cashfree_sandbox') THEN 'cashfree' ELSE 'razorpay' END";
    private static PaymentAttempt Attempt(NpgsqlDataReader r) => new(r.GetGuid(0),r.GetGuid(1),r.GetGuid(2),
        r.GetGuid(3),r.GetString(4),r.GetInt64(5),r.GetString(6),r.GetString(7),
        r.IsDBNull(8)?null:r.GetGuid(8),r.IsDBNull(9)?null:r.GetString(9),r.GetInt64(10),r.GetString(11));

    private static async Task<long> ReservedAsync(NpgsqlTransaction tx, BillingScope s, Guid bill, Guid? exclude, CancellationToken ct)
    {
        await using var cmd = ScopedCommand(tx,s,"""
            SELECT COALESCE(sum(amount),0)::bigint FROM public.restaurant_payment_attempts
            WHERE tenant_id=@tenant AND outlet_id=@outlet AND bill_id=@bill AND id<>@exclude
              AND status IN ('pending','creating','review')
            """);
        cmd.Parameters.AddWithValue("bill",bill);
        cmd.Parameters.AddWithValue("exclude",exclude ?? Guid.Empty);
        return (long)(await cmd.ExecuteScalarAsync(ct))!;
    }

    private static async Task<OutletPaymentPolicy> PolicyAsync(NpgsqlTransaction tx, BillingScope s,CancellationToken ct)
    {
        await using var cmd = ScopedCommand(tx,s,"""
            SELECT t.payment_cash,t.payment_upi,t.payment_debit_card,t.payment_credit_card,p.policy::text,p.version
            FROM public.tenants t LEFT JOIN public.outlet_payment_preferences p
              ON p.tenant_id=t.id AND p.outlet_id=@outlet WHERE t.id=@tenant AND t.is_active
            """);
        await using var r=await cmd.ExecuteReaderAsync(ct);
        if(!await r.ReadAsync(ct)) throw new InvalidOperationException();
        var policy=r.IsDBNull(4)?null:JsonSerializer.Deserialize<OutletPaymentPolicy>(r.GetString(4));
        long version=r.IsDBNull(5)?0:r.GetInt64(5);
        if(policy is { Inherit:false }) return policy with { Version=version };
        return new(version,true,r.GetBoolean(0),r.GetBoolean(1),r.GetBoolean(2),r.GetBoolean(3),false,false,
            policy?.Payee ?? "", policy?.Terminal ?? "");
    }

    public Task<BillingResult<object>> OutletPolicyAsync(BillingScope s, bool setup, OutletPaymentPolicy? change, CancellationToken ct, CashfreeBinding? binding = null)
        => WithRequestScope<object>(s,setup ? [Permissions.TenantManage] : CollectAccess, IsolationLevel.ReadCommitted, async tx =>
        {
            await using var check=ScopedCommand(tx,s,"SELECT to_regclass('public.restaurant_payment_attempts') IS NOT NULL");
            if(await check.ExecuteScalarAsync(ct) is not true)
                return change is null ? new(BillingOutcome.Success,new LegacyPolicy()) : new(BillingOutcome.Unavailable);
            if(change is not null)
            {
                if(!setup || !change.Valid) return new(BillingOutcome.Invalid);
                await tx.NameActorAsync(ct);
                await LiveDiningRepository.LockOutlet(tx.Connection!,tx,s.TenantId,s.OutletId,s.ActorId,ct);
                var current=await PolicyAsync(tx,s,ct);
                if(current.Version!=change.Version) return new(BillingOutcome.Conflict);
                if(change is { Inherit:false, Online:true, Gateway:"cashfree" })
                {
                    if(binding is null) return new(BillingOutcome.Unavailable);
                    await using var bind=ScopedCommand(tx,s,"""
                        INSERT INTO public.payment_connections AS pc(id,tenant_id,mode,merchant,auth_type,connected_by)
                        VALUES(@id,@tenant,'cashfree_sandbox',@merchant,@auth,@actor)
                        ON CONFLICT(mode,merchant) DO UPDATE SET active=true,connected_by=@actor
                        WHERE pc.tenant_id=@tenant AND pc.auth_type=@auth
                        """);
                    bind.Parameters.AddWithValue("id",Guid.NewGuid());
                    bind.Parameters.AddWithValue("merchant",binding.Merchant);
                    bind.Parameters.AddWithValue("auth",binding.Auth);
                    bind.Parameters.AddWithValue("actor",s.ActorId);
                    if(await bind.ExecuteNonQueryAsync(ct)!=1) return new(BillingOutcome.Conflict);
                }
                await using var save=ScopedCommand(tx,s,"""
                    INSERT INTO public.outlet_payment_preferences AS p(tenant_id,outlet_id,policy,version,updated_by)
                    VALUES(@tenant,@outlet,@policy::jsonb,1,@actor)
                    ON CONFLICT(tenant_id,outlet_id) DO UPDATE SET policy=excluded.policy,version=p.version+1,
                      updated_by=@actor,updated_at=now() WHERE p.version=@version RETURNING version
                    """);
                save.Parameters.AddWithValue("policy",JsonSerializer.Serialize(change));
                save.Parameters.AddWithValue("actor",s.ActorId);
                save.Parameters.AddWithValue("version",change.Version);
                if(await save.ExecuteScalarAsync(ct) is null) return new(BillingOutcome.Conflict);
                await AuditPaymentAsync(tx,s,"policy_updated",s.OutletId,ct);
            }
            var policy=await PolicyAsync(tx,s,ct);
            return new(BillingOutcome.Success,new OutletCollection(policy));
        },ct);

    private static async Task AuditPaymentAsync(NpgsqlTransaction tx,BillingScope s,string action,Guid subject,CancellationToken ct)
    {
        await using var cmd=ScopedCommand(tx,s,"""
            INSERT INTO public.restaurant_payment_activity(tenant_id,outlet_id,actor,action,subject)
            VALUES(@tenant,@outlet,@actor,@action,@subject)
            """);
        cmd.Parameters.AddWithValue("actor",s.ActorId);
        cmd.Parameters.AddWithValue("action",action);
        cmd.Parameters.AddWithValue("subject",subject);
        await cmd.ExecuteNonQueryAsync(ct);
    }

    public Task<BillingResult<List<PaymentAttempt>>> PendingAsync(BillingScope s,Guid bill,CancellationToken ct)
        => WithRequestScope<List<PaymentAttempt>>(s,CollectAccess,IsolationLevel.ReadCommitted,async tx =>
        {
            await using var cmd=ScopedCommand(tx,s,"SELECT "+AttemptColumns+"""
                 FROM public.restaurant_payment_attempts WHERE tenant_id=@tenant AND outlet_id=@outlet
                 AND bill_id=@bill AND status IN ('pending','creating','review') ORDER BY created_at
                """);
            cmd.Parameters.AddWithValue("bill",bill);
            await using var r=await cmd.ExecuteReaderAsync(ct);
            List<PaymentAttempt> items=[];
            while(await r.ReadAsync(ct)) items.Add(Attempt(r));
            return new(BillingOutcome.Success,items);
        },ct);

    public Task<BillingResult<PaymentAttempt>> StartAsync(BillingScope s,Guid bill,StartPayment input,string? mode,string? testFingerprint,CancellationToken ct, CashfreeBinding? cashfree = null)
        => WithRequestScope<PaymentAttempt>(s,CollectAccess,IsolationLevel.ReadCommitted,async tx =>
        {
            if(input.OperationId==Guid.Empty || input.Method=="cash" || input.ExpectedVersion<0) return new(BillingOutcome.Invalid);
            await LiveDiningRepository.LockOutlet(tx.Connection!,tx,s.TenantId,s.OutletId,s.ActorId,ct);
            await using var replay=ScopedCommand(tx,s,"SELECT "+AttemptColumns+
                " FROM public.restaurant_payment_attempts WHERE tenant_id=@tenant AND outlet_id=@outlet AND operation_id=@op");
            replay.Parameters.AddWithValue("op",input.OperationId);
            await using(var r=await replay.ExecuteReaderAsync(ct))
                if(await r.ReadAsync(ct))
                {
                    var prior=Attempt(r);
                    return prior.BillId==bill && prior.Actor==s.ActorId && prior.Method==input.Method
                        && prior.AmountMinor==input.AmountMinor && prior.Version==input.ExpectedVersion
                        ? new(BillingOutcome.Success,prior) : new(BillingOutcome.Conflict);
                }
            var policy=await PolicyAsync(tx,s,ct);
            if(!policy.Allows(input.Method)) return new(BillingOutcome.Invalid);
            var gateway=input.Method=="gateway";
            Guid? connection=null;
            if(gateway && input.ExpectedGateway is not null && input.ExpectedGateway!=policy.Gateway)
                return new(BillingOutcome.Conflict);
            var useCashfree=gateway && policy.Gateway=="cashfree";
            if(useCashfree)
            {
                if(cashfree is null) return new(BillingOutcome.Unavailable);
                if(!input.ValidCashfreeDetails) return new(BillingOutcome.Invalid);
                await using var merchant=ScopedCommand(tx,s,"""
                    SELECT id FROM public.payment_connections WHERE tenant_id=@tenant AND mode='cashfree_sandbox'
                      AND merchant=@merchant AND auth_type=@auth AND active FOR SHARE
                    """);
                merchant.Parameters.AddWithValue("merchant",cashfree.Merchant);
                merchant.Parameters.AddWithValue("auth",cashfree.Auth);
                connection=await merchant.ExecuteScalarAsync(ct) as Guid?;
                if(!connection.HasValue) return new(BillingOutcome.Unavailable);
            }
            else if(gateway)
            {
                if(mode is null) return new(BillingOutcome.Unavailable);
                await using var merchant=ScopedCommand(tx,s,"SELECT id FROM public.payment_connections WHERE tenant_id=@tenant AND mode=@mode AND active "+
                    "AND ((@key='' AND auth_type='oauth') OR (auth_type='api_key' AND merchant=@key AND mode='test')) FOR SHARE");
                merchant.Parameters.AddWithValue("key",testFingerprint ?? "");
                merchant.Parameters.AddWithValue("mode",mode);
                connection=await merchant.ExecuteScalarAsync(ct) as Guid?;
                if(!connection.HasValue) return new(BillingOutcome.Unavailable);
            }

            await using var balance=ScopedCommand(tx,s,"""
                SELECT b.total_minor-COALESCE((SELECT sum(amount_minor) FROM public.restaurant_bill_payments
                    WHERE bill_id=b.id AND outlet_id=@outlet AND tenant_id=@tenant),0)::bigint
                FROM public.restaurant_bills b WHERE id=@bill AND tenant_id=@tenant AND outlet_id=@outlet
                  AND superseded_at IS NULL AND version=@version AND status IN ('issued','partially_paid') AND currency='INR' FOR UPDATE
                """);
            balance.Parameters.AddWithValue("bill",bill);
            balance.Parameters.AddWithValue("version",input.ExpectedVersion);
            if(await balance.ExecuteScalarAsync(ct) is not long remaining ||
               !PaymentReservation.Fits(remaining,await ReservedAsync(tx,s,bill,null,ct),input.AmountMinor))
                return new(BillingOutcome.Conflict);
            var destination=useCashfree?"Cashfree · Test mode":gateway?(mode=="test"?"Razorpay · Test mode":"Razorpay"):input.Method is "upi" or "bank_transfer"?policy.Payee:policy.Terminal;
            await using var add=ScopedCommand(tx,s,"""
                INSERT INTO public.restaurant_payment_attempts
                (id,tenant_id,outlet_id,bill_id,actor,operation_id,version,method,amount,status,destination,connection_id)
                VALUES(@id,@tenant,@outlet,@bill,@actor,@op,@version,@method,@amount,@status,@destination,@connection)
                RETURNING
                """+" "+AttemptColumns);
            var id=Guid.NewGuid();
            add.Parameters.AddWithValue("id",id);
            add.Parameters.AddWithValue("bill",bill);
            add.Parameters.AddWithValue("actor",s.ActorId);
            add.Parameters.AddWithValue("op",input.OperationId);
            add.Parameters.AddWithValue("method",input.Method);
            add.Parameters.AddWithValue("amount",input.AmountMinor);
            add.Parameters.AddWithValue("version",input.ExpectedVersion);
            add.Parameters.AddWithValue("status",gateway?"creating":"pending");
            add.Parameters.AddWithValue("destination",destination.Trim());
            add.Parameters.AddWithValue("connection",NpgsqlTypes.NpgsqlDbType.Uuid,(object?)connection??DBNull.Value);
            await AuditPaymentAsync(tx,s,"started",id,ct);
            await using var result=await add.ExecuteReaderAsync(ct);
            await result.ReadAsync(ct);
            return new(BillingOutcome.Created,Attempt(result));
        },ct);

    public Task<BillingResult<object>> VerifyManualAsync(BillingScope s,Guid bill,Guid id,VerifyPayment input,bool reject,CancellationToken ct)
        => WithRequestScope<object>(s,[..CollectAccess,Permissions.BillingSettle],IsolationLevel.ReadCommitted,async tx =>
        {
            if(!input.Valid(reject)) return new(BillingOutcome.Invalid);
            await LiveDiningRepository.LockOutlet(tx.Connection!,tx,s.TenantId,s.OutletId,s.ActorId,ct);
            return await ResolveAsync(tx,s,bill,id,input.CleanReference,reject,null,ct);
        },ct);

    // Internal worker only. Scope, method and reference come from a verified merchant capture.
    public async Task<BillingResult<object>> ApplyCaptureAsync(BillingScope s,PaymentAttempt attempt,string payment,PaymentMethod method,CancellationToken ct)
    {
        await using var c=new NpgsqlConnection(configuration.GetConnectionString("DefaultConnection"));
        await c.OpenAsync(ct);
        await using var tx=await c.BeginTransactionAsync(ct);
        var result=await ResolveAsync(tx,s,attempt.BillId,attempt.Id,payment,false,method,ct);
        if(result.Outcome==BillingOutcome.Created) await tx.CommitAsync(ct);
        return result;
    }

    private static async Task<BillingResult<object>> ResolveAsync(NpgsqlTransaction tx,BillingScope s,Guid bill,Guid id,
        string? reference,bool reject,PaymentMethod? captured,CancellationToken ct)
    {
        await using var find=ScopedCommand(tx,s,"SELECT "+AttemptColumns+",reference FROM public.restaurant_payment_attempts "+
            "WHERE id=@id AND tenant_id=@tenant AND outlet_id=@outlet AND bill_id=@bill FOR UPDATE");
        find.Parameters.AddWithValue("bill",bill);
        find.Parameters.AddWithValue("id",id);
        PaymentAttempt item;
        var state=reject?"rejected":"confirmed";
        await using(var reader=await find.ExecuteReaderAsync(ct))
        {
            if(!await reader.ReadAsync(ct)) return new(BillingOutcome.NotFound);
            item=Attempt(reader);
            if((item.Method=="gateway")!=captured.HasValue) return new(BillingOutcome.Forbidden);
            if(reference is null && !VerifyPayment.MayOmitReference(item.Method)) return new(BillingOutcome.Invalid);
            if(item.Status==state && (reader.IsDBNull(12)?null:reader.GetString(12))==reference) return new(BillingOutcome.Success,new {state});
            if(item.Status!="pending") return new(BillingOutcome.Conflict);
        }
        if(!reject)
        {
            var method=captured ?? (item.Method switch {
                "upi"=>PaymentMethod.Upi,"bank_transfer"=>PaymentMethod.BankTransfer,
                "debit_card"=>PaymentMethod.DebitCard,"credit_card"=>PaymentMethod.CreditCard,
                _=>throw new InvalidOperationException()
            });
            await using var version=ScopedCommand(tx,s,
                "SELECT version FROM public.restaurant_bills WHERE id=@bill AND tenant_id=@tenant AND outlet_id=@outlet");
            version.Parameters.AddWithValue("bill",bill);
            if(await version.ExecuteScalarAsync(ct) is not long current) return new(BillingOutcome.NotFound);
            var request=new RecordPaymentRequest(bill,id,current,method,item.AmountMinor,null);
            var result=await RecordInAsync(tx.Connection!,tx,s,request,PaymentHash(s,request),ct,confirmedAttempt:id);
            if(result.Outcome!=BillingOutcome.Created) return new(BillingOutcome.Conflict);
        }
        await using var finish=ScopedCommand(tx,s,"""
            UPDATE public.restaurant_payment_attempts SET status=@status,reference=@ref,
              provider_payment=CASE WHEN method='gateway' THEN @ref END,verified_by=@actor,resolved_at=now()
            WHERE tenant_id=@tenant AND outlet_id=@outlet AND id=@id AND status='pending'
            """);
        finish.Parameters.AddWithValue("id",id);
        finish.Parameters.AddWithValue("status",state);
        finish.Parameters.AddWithValue("actor",s.ActorId);
        finish.Parameters.AddWithValue("ref",NpgsqlTypes.NpgsqlDbType.Text,(object?)reference??DBNull.Value);
        if(await finish.ExecuteNonQueryAsync(ct)!=1) return new(BillingOutcome.Conflict);
        await AuditPaymentAsync(tx,s,captured.HasValue?"gateway_captured":reference is null?"confirmed_without_reference":state,id,ct);
        return new(BillingOutcome.Created,new {state});
    }
}
