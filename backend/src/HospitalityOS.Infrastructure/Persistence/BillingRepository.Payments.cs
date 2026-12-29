using System.Data;
using System.Security.Cryptography;
using System.Text.Json;
using HospitalityOS.Application.Billing;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using Microsoft.Extensions.Configuration;
using Npgsql;
using NpgsqlTypes;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed partial class BillingRepository
{
    private const string PaymentColumns="id,bill_id,operation_id,method,amount_minor,cash_tendered_minor,cash_change_minor,remaining_minor,resulting_bill_version,recorded_by,recorded_at,"+
        // Read by name, so bills open before the updates that add these columns.
        "(to_jsonb(restaurant_bill_payments)->>'tip_minor')::bigint,to_jsonb(restaurant_bill_payments)->>'payment_note'";
    private const int PaymentColumnCount=13;
    private static string? PaymentCode(PaymentMethod method)=>method switch {
        PaymentMethod.Cash=>"cash",PaymentMethod.Upi=>"upi",PaymentMethod.DebitCard=>"debit_card",PaymentMethod.CreditCard=>"credit_card",PaymentMethod.Due=>"due",
        PaymentMethod.BankTransfer=>"bank_transfer", PaymentMethod.Card=>"card",
        PaymentMethod.NetBanking=>"netbanking", PaymentMethod.Wallet=>"wallet", PaymentMethod.OtherGateway=>"other_gateway",PaymentMethod.Other=>"other",_=>null
    };
    private static RecordedPayment ReadPayment(NpgsqlDataReader rd)=>new(rd.GetGuid(0),rd.GetGuid(1),rd.GetGuid(2),
        rd.GetString(3) switch {"cash"=>PaymentMethod.Cash,"upi"=>PaymentMethod.Upi,"debit_card"=>PaymentMethod.DebitCard,"credit_card"=>PaymentMethod.CreditCard,"due"=>PaymentMethod.Due,
            "bank_transfer"=>PaymentMethod.BankTransfer,"card"=>PaymentMethod.Card,"netbanking"=>PaymentMethod.NetBanking,
            "wallet"=>PaymentMethod.Wallet,"other_gateway"=>PaymentMethod.OtherGateway,"other"=>PaymentMethod.Other,_=>throw new InvalidOperationException("Unknown payment method")},
        rd.GetInt64(4),rd.IsDBNull(5)?null:rd.GetInt64(5),rd.GetInt64(6),rd.GetInt64(7),rd.GetInt64(8),rd.GetGuid(9),rd.GetFieldValue<DateTimeOffset>(10))
        { TipMinor=rd.IsDBNull(11)?0:rd.GetInt64(11), Note=rd.IsDBNull(12)?null:rd.GetString(12) };

    /// <summary>The replay fingerprint of a payment. Shared by the payment call and the one-step cash settle, so either can finish the other's attempt.</summary>
    /// <remarks>The tip and note are added only when used, so a payment started before an update still matches after it.</remarks>
    public static string PaymentHash(BillingScope scope,RecordPaymentRequest r)
    {
        var request=new {r.BillId,r.OperationId,r.ExpectedVersion,r.Method,r.AmountMinor,r.CashTenderedMinor};
        var tipMinor=r.TipMinor;
        object asked=r.Note is {} note?new {scope,request,tipMinor,note}:tipMinor==0?new {scope,request}:new {scope,request,tipMinor};
        return Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(asked))).ToLowerInvariant();
    }

    public async Task<BillingResult<RecordedPayment>> RecordAsync(BillingScope scope,RecordPaymentRequest request,CancellationToken ct)
    {
        BillingResult<RecordedPayment> Fail(BillingOutcome outcome,string code)=>new(outcome,ErrorCode:code);
        var method=PaymentCode(request.Method);
        if(request.BillId==Guid.Empty||request.OperationId==Guid.Empty||request.ExpectedVersion<0||method is null||request.Method==PaymentMethod.Due||request.AmountMinor<=0||request.AmountMinor>BillingCalculator.MaximumMinor||!request.ValidNote)
            return Fail(BillingOutcome.Invalid,"invalid_payment_request");
        var hash=PaymentHash(scope,request);
        try {
            var cs=configuration.GetConnectionString("DefaultConnection");
            if(string.IsNullOrWhiteSpace(cs))return Fail(BillingOutcome.Unavailable,"billing_storage_unavailable");
            await using var c=new NpgsqlConnection(cs);await c.OpenAsync(ct);
            await using var tx=await c.BeginTransactionAsync(IsolationLevel.ReadCommitted,ct);
            await LiveDiningRepository.AuthorizeAll(c,tx,scope.TenantId,scope.OutletId,scope.ActorId,[Permissions.PaymentsCollect,Permissions.BillingRead],ct);
            await LiveDiningRepository.LockOutlet(c,tx,scope.TenantId,scope.OutletId,scope.ActorId,ct);
            var recorded=await RecordInAsync(c,tx,scope,request,hash,ct);
            if(recorded.Outcome==BillingOutcome.Created)await tx.CommitAsync(ct);
            return recorded;
        }
        catch(LiveDiningAccessException){return Fail(BillingOutcome.Forbidden,"access_denied");}
        catch(PostgresException e) when(e.SqlState is PostgresErrorCodes.UniqueViolation or PostgresErrorCodes.SerializationFailure or PostgresErrorCodes.DeadlockDetected){return Fail(BillingOutcome.Conflict,"concurrent_change");}
        catch(NpgsqlException){return Fail(BillingOutcome.Unavailable,"billing_storage_unavailable");}
        catch(OverflowException){return Fail(BillingOutcome.Unavailable,"financial_bound_exceeded");}
        catch(InvalidOperationException){return Fail(BillingOutcome.Unavailable,"payment_record_unavailable");}
    }

    /// <summary>
    /// Records one payment inside the caller's transaction, after the caller has authorized the actor and locked the outlet.
    /// Returns Success for a replay of the same operation and Created for a new payment; the caller commits.
    /// A due payment needs <paramref name="dueCustomer"/>.
    /// </summary>
    private static async Task<BillingResult<RecordedPayment>> RecordInAsync(NpgsqlConnection c,NpgsqlTransaction tx,BillingScope scope,RecordPaymentRequest request,string hash,CancellationToken ct,Guid? dueCustomer=null, Guid? confirmedAttempt=null)
    {
        BillingResult<RecordedPayment> Fail(BillingOutcome outcome,string code)=>new(outcome,ErrorCode:code);
        var method=PaymentCode(request.Method)!;
        var tipMinor=request.TipMinor;
        NpgsqlCommand Sql(string sql,params (string,object)[] args){
            var cmd=new NpgsqlCommand(sql,c,tx);
            cmd.Parameters.AddWithValue("tenant",scope.TenantId);cmd.Parameters.AddWithValue("outlet",scope.OutletId);
            cmd.Parameters.AddWithValue("bill",request.BillId);cmd.Parameters.AddWithValue("op",request.OperationId);cmd.Parameters.AddWithValue("actor",scope.ActorId);
            foreach(var (name,value) in args)cmd.Parameters.AddWithValue(name,value);
            return cmd;
        }
        const string scoped="tenant_id=@tenant AND outlet_id=@outlet";
        // Replay before checking the current balance/version, but only after reauthorization.
        await using(var cmd=Sql("SELECT "+PaymentColumns+",request_hash FROM public.restaurant_bill_payments WHERE "+scoped+" AND operation_id=@op"))
        await using(var rd=await cmd.ExecuteReaderAsync(ct)){
            if(await rd.ReadAsync(ct)){
                var prior=ReadPayment(rd);
                if(prior.BillId!=request.BillId||prior.RecordedBy!=scope.ActorId||rd.GetString(PaymentColumnCount)!=hash)return Fail(BillingOutcome.Conflict,"operation_conflict");
                return new(BillingOutcome.Success,prior);
            }
        }
        Guid? session;
        await using (var cmd = Sql("SELECT session_id FROM public.restaurant_bills WHERE "+scoped+" AND id=@bill AND superseded_at IS NULL"))
        {
            var value = await cmd.ExecuteScalarAsync(ct);
            if (value is null) return Fail(BillingOutcome.NotFound,"bill_not_found");
            session = value as Guid?;
        }
        if (session.HasValue)
        {
            await using var visit = Sql("SELECT 1 FROM public.dining_sessions WHERE "+scoped+
                " AND id=@session AND billing_mode='session' AND closed_at IS NULL FOR UPDATE", ("session", session.Value));
            if (await visit.ExecuteScalarAsync(ct) is null) return Fail(BillingOutcome.Conflict,"session_not_eligible");
        }
        await using (var cmd = Sql("""
            SELECT o.status,o.version,c.order_version,o.session_id
            FROM public.restaurant_bill_orders c JOIN public.restaurant_orders o ON o.id=c.order_id
            WHERE c.bill_id=@bill AND c.tenant_id=@tenant AND c.outlet_id=@outlet
            ORDER BY o.id FOR UPDATE OF o
            """))
        await using (var reader = await cmd.ExecuteReaderAsync(ct))
        {
            if (!reader.HasRows) return Fail(BillingOutcome.Conflict,"missing_coverage");
            while (await reader.ReadAsync(ct))
                if (reader.GetString(0)!="confirmed" || reader.GetInt64(1)!=reader.GetInt64(2) ||
                    (session.HasValue && session.Value!=reader.GetGuid(3)))
                    return Fail(BillingOutcome.Conflict,"order_not_eligible");
        }
        long total,version;string status;
        await using(var cmd=Sql("SELECT total_minor,version,status,currency FROM public.restaurant_bills WHERE "+scoped+" AND id=@bill FOR UPDATE"))
        await using(var rd=await cmd.ExecuteReaderAsync(ct)){
            if(!await rd.ReadAsync(ct))return Fail(BillingOutcome.NotFound,"bill_not_found");
            total=rd.GetInt64(0);version=rd.GetInt64(1);status=rd.GetString(2);
            if(rd.GetString(3)!="INR"||status is not ("issued" or "partially_paid")||version!=request.ExpectedVersion)return Fail(BillingOutcome.Conflict,"payment_state_conflict");
        }
        var priorPayments = new List<RecordedPayment>();
        await using (var cmd = Sql("SELECT "+PaymentColumns+" FROM public.restaurant_bill_payments WHERE "+scoped+
            " AND bill_id=@bill ORDER BY resulting_bill_version FOR UPDATE"))
        await using (var rd = await cmd.ExecuteReaderAsync(ct))
            while (await rd.ReadAsync(ct)) priorPayments.Add(ReadPayment(rd));
        if (!PaymentCalculator.ValidLedger(total, status, version, priorPayments))
            return Fail(BillingOutcome.Conflict,"invalid_ledger");
        var paid = priorPayments.Sum(p => p.AmountMinor);
        HospitalityOS.Application.Billing.PaymentPreferences preferences;
        bool? duesEnabled,otherEnabled;
        bool verifiedFlow;
        // to_jsonb reads bill_dues_enabled and payment_other by name: null means the update that adds it is not applied yet.
        await using(var cmd=Sql("SELECT payment_cash,payment_upi,payment_debit_card,payment_credit_card,(to_jsonb(t)->'bill_dues_enabled')::text,to_regclass('public.restaurant_payment_attempts') IS NOT NULL,(to_jsonb(t)->>'payment_other')::boolean FROM public.tenants t WHERE id=@tenant AND is_active"))
        await using(var rd=await cmd.ExecuteReaderAsync(ct)){
            if(!await rd.ReadAsync(ct))return Fail(BillingOutcome.Forbidden,"access_denied");
            verifiedFlow=rd.GetBoolean(5);
            duesEnabled=rd.IsDBNull(4)?null:rd.GetString(4)=="true";
            otherEnabled=rd.IsDBNull(6)?null:rd.GetBoolean(6);
            preferences=new(rd.GetBoolean(0),rd.GetBoolean(1),rd.GetBoolean(2),rd.GetBoolean(3),duesEnabled==true&&dueCustomer is not null,Other:otherEnabled==true);
        }
        if((tipMinor!=0||request.Method==PaymentMethod.Due)&&duesEnabled is null)return Fail(BillingOutcome.Conflict,"tips_dues_unavailable");
        if((request.Method==PaymentMethod.Other||(tipMinor!=0&&request.Method!=PaymentMethod.Cash))&&otherEnabled is null)return Fail(BillingOutcome.Conflict,"other_payment_unavailable");
        if(request.Method==PaymentMethod.Other&&otherEnabled!=true)return Fail(BillingOutcome.Conflict,"other_payment_disabled");
        if(request.Method==PaymentMethod.Due&&duesEnabled!=true)return Fail(BillingOutcome.Conflict,"dues_disabled");
        if (verifiedFlow)
        {
            if (confirmedAttempt is null && request.Method is not (PaymentMethod.Cash or PaymentMethod.Due))
                return Fail(BillingOutcome.Invalid, "merchant_confirmation_required");
            var held = await ReservedAsync(tx, scope, request.BillId, confirmedAttempt, ct);
            if (!PaymentReservation.Fits(total-paid, held, request.AmountMinor))
                return Fail(BillingOutcome.Conflict, "payment_reserved");
            if (confirmedAttempt.HasValue)
                preferences = new(false,true,true,true,false,true);
            else if (request.Method == PaymentMethod.Cash)
                preferences = preferences with { Cash = (await PolicyAsync(tx,scope,ct)).Cash };
        }
        PaymentAmounts amounts;
        try
        {
            amounts = session.HasValue
                ? PaymentCalculator.CalculateSession(total,paid,request.Method,request.AmountMinor,request.CashTenderedMinor,preferences,tipMinor)
                : PaymentCalculator.Calculate(total,paid,request.Method,request.AmountMinor,request.CashTenderedMinor,preferences,tipMinor);
        }
        catch(ArgumentException){return Fail(BillingOutcome.Invalid,"invalid_payment_amount_or_method");}
        var next=checked(version+1);var paymentId=Guid.NewGuid();
        var nextStatus=amounts.RemainingMinor==0?"paid":"partially_paid";
        await using(var cmd=Sql("UPDATE public.restaurant_bills SET status=@nextStatus,version=@next WHERE "+scoped+" AND id=@bill AND version=@version AND status=@status",("status",status),("nextStatus",nextStatus),("next",next),("version",version)))
            if(await cmd.ExecuteNonQueryAsync(ct)!=1)return Fail(BillingOutcome.Conflict,"payment_state_conflict");
        await using(var cmd=Sql("INSERT INTO public.restaurant_bill_events(bill_id,tenant_id,outlet_id,version,event_type,actor_id,operation_id) VALUES(@bill,@tenant,@outlet,@next,'payment_recorded',@actor,@op)",("next",next)))
            await cmd.ExecuteNonQueryAsync(ct);
        RecordedPayment result;
        // Tip, customer and note columns are named only when used, so plain payments work before the updates that add them.
        var extra=tipMinor!=0||dueCustomer is not null;
        var insert="INSERT INTO public.restaurant_bill_payments(id,bill_id,tenant_id,outlet_id,operation_id,request_hash,method,amount_minor,recorded_by,cash_tendered_minor,cash_change_minor,resulting_bill_version,remaining_minor"+
            (extra?",tip_minor,due_customer_id":"")+(request.Note is null?"":",payment_note")+") VALUES(@id,@bill,@tenant,@outlet,@op,@hash,@method,@amount,@actor,@tender,@change,@next,@remaining"+(extra?",@tip,@customer":"")+(request.Note is null?"":",@note")+") RETURNING "+PaymentColumns;
        await using(var cmd=Sql(insert,("id",paymentId),("hash",hash),("method",method),("amount",amounts.AmountMinor),("change",amounts.ChangeMinor),("next",next),("remaining",amounts.RemainingMinor))){
            cmd.Parameters.AddWithValue("tender",NpgsqlDbType.Bigint,(object?)amounts.CashTenderedMinor??DBNull.Value);
            if(request.Note is not null)cmd.Parameters.AddWithValue("note",request.Note);
            if(extra){
                cmd.Parameters.AddWithValue("tip",tipMinor);
                cmd.Parameters.AddWithValue("customer",NpgsqlDbType.Uuid,(object?)(request.Method==PaymentMethod.Due?dueCustomer:null)??DBNull.Value);
            }
            await using var rd=await cmd.ExecuteReaderAsync(ct);
            if(!await rd.ReadAsync(ct))throw new InvalidOperationException("Payment insert missing");
            result=ReadPayment(rd);
        }
        return new(BillingOutcome.Created,result);
    }

    public Task<BillingResult<BillPaymentLedger>> LedgerAsync(BillingScope scope,Guid billId,CancellationToken ct)
        => ReadBillAsync<BillPaymentLedger>(scope,billId,async(c,tx,sql)=>{
            long total,version;string currency,status;
            await using(var cmd=sql("SELECT total_minor,version,currency,status FROM public.restaurant_bills WHERE id=@bill AND tenant_id=@tenant AND outlet_id=@outlet"))
            await using(var rd=await cmd.ExecuteReaderAsync(ct)){
                if(!await rd.ReadAsync(ct))return new(BillingOutcome.NotFound,ErrorCode:"bill_not_found");
                total=rd.GetInt64(0);version=rd.GetInt64(1);currency=rd.GetString(2);status=rd.GetString(3);
            }
            var payments=new List<RecordedPayment>();
            await using(var cmd=sql("SELECT "+PaymentColumns+" FROM public.restaurant_bill_payments WHERE bill_id=@bill AND tenant_id=@tenant AND outlet_id=@outlet ORDER BY resulting_bill_version"))
            await using(var rd=await cmd.ExecuteReaderAsync(ct))while(await rd.ReadAsync(ct))payments.Add(ReadPayment(rd));
            var paid=payments.Sum(p=>p.AmountMinor);
            if(currency!="INR"||!PaymentCalculator.ValidLedger(total,status,version,payments))return new(BillingOutcome.Unavailable,ErrorCode:"payment_record_unavailable");
            await using var check=sql("SELECT to_regclass('public.restaurant_payment_attempts') IS NOT NULL");
            var verified=await check.ExecuteScalarAsync(ct) is true;
            var held=verified ? await ReservedAsync(tx,scope,billId,null,ct) : 0;
            var cash=!verified || (await PolicyAsync(tx,scope,ct)).Cash;
            long credit=payments.Where(p=>p.Method==PaymentMethod.Due).Sum(p=>p.AmountMinor);
            long refunded=0;
            if(verified)
            {
                await using var summary=sql("""
                    SELECT COALESCE(sum((SELECT sum(amount_minor) FROM public.restaurant_due_collections d
                        WHERE d.due_payment_id=p.id AND d.tenant_id=@tenant AND d.outlet_id=@outlet)),0)::bigint,
                      COALESCE(sum((SELECT sum(amount) FROM public.restaurant_payment_refunds r
                        WHERE r.payment_id=p.id AND r.tenant_id=@tenant AND r.outlet_id=@outlet AND r.state='processed')),0)::bigint
                    FROM public.restaurant_bill_payments p WHERE p.bill_id=@bill AND p.tenant_id=@tenant AND p.outlet_id=@outlet
                    """);
                await using var reader=await summary.ExecuteReaderAsync(ct);
                await reader.ReadAsync(ct);
                credit-=reader.GetInt64(0);
                refunded=reader.GetInt64(1);
            }
            return new(BillingOutcome.Success,new(billId,currency,status,version,total,paid,total-paid,payments,held,cash,
                verified?paid-credit:null,credit,refunded,verified && configuration["Billing:RefundExecutionEnabled"]=="true"));
        },ct);
}
