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
    private const string PaymentColumns="id,bill_id,operation_id,method,amount_minor,cash_tendered_minor,cash_change_minor,remaining_minor,resulting_bill_version,recorded_by,recorded_at";
    private static string? PaymentCode(PaymentMethod method)=>method switch {
        PaymentMethod.Cash=>"cash",PaymentMethod.Upi=>"upi",PaymentMethod.DebitCard=>"debit_card",PaymentMethod.CreditCard=>"credit_card",_=>null
    };
    private static RecordedPayment ReadPayment(NpgsqlDataReader rd)=>new(rd.GetGuid(0),rd.GetGuid(1),rd.GetGuid(2),
        rd.GetString(3) switch {"cash"=>PaymentMethod.Cash,"upi"=>PaymentMethod.Upi,"debit_card"=>PaymentMethod.DebitCard,"credit_card"=>PaymentMethod.CreditCard,_=>throw new InvalidOperationException("Unknown payment method")},
        rd.GetInt64(4),rd.IsDBNull(5)?null:rd.GetInt64(5),rd.GetInt64(6),rd.GetInt64(7),rd.GetInt64(8),rd.GetGuid(9),rd.GetFieldValue<DateTimeOffset>(10));

    public async Task<BillingResult<RecordedPayment>> RecordAsync(BillingScope scope,RecordPaymentRequest request,CancellationToken ct)
    {
        BillingResult<RecordedPayment> Fail(BillingOutcome outcome,string code)=>new(outcome,ErrorCode:code);
        var method=PaymentCode(request.Method);
        if(request.BillId==Guid.Empty||request.OperationId==Guid.Empty||request.ExpectedVersion<0||method is null||request.AmountMinor<=0||request.AmountMinor>BillingCalculator.MaximumMinor)
            return Fail(BillingOutcome.Invalid,"invalid_payment_request");
        var hash=Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new {scope,request}))).ToLowerInvariant();
        try {
            var cs=configuration.GetConnectionString("DefaultConnection");
            if(string.IsNullOrWhiteSpace(cs))return Fail(BillingOutcome.Unavailable,"billing_storage_unavailable");
            await using var c=new NpgsqlConnection(cs);await c.OpenAsync(ct);
            await using var tx=await c.BeginTransactionAsync(IsolationLevel.ReadCommitted,ct);
            await LiveDiningRepository.Authorize(c,tx,scope.TenantId,scope.OutletId,scope.ActorId,Permissions.PaymentsCollect,ct);
            await LiveDiningRepository.Authorize(c,tx,scope.TenantId,scope.OutletId,scope.ActorId,Permissions.BillingRead,ct);
            await LiveDiningRepository.LockOutlet(c,tx,scope.TenantId,scope.OutletId,scope.ActorId,ct);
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
                    if(prior.BillId!=request.BillId||prior.RecordedBy!=scope.ActorId||rd.GetString(11)!=hash)return Fail(BillingOutcome.Conflict,"operation_conflict");
                    return new(BillingOutcome.Success,prior);
                }
            }
            Guid order;
            await using(var cmd=Sql("SELECT order_id FROM public.restaurant_bills WHERE "+scoped+" AND id=@bill")){
                if(await cmd.ExecuteScalarAsync(ct) is not Guid id)return Fail(BillingOutcome.NotFound,"bill_not_found");order=id;
            }
            await using(var cmd=Sql("SELECT 1 FROM public.restaurant_orders WHERE "+scoped+" AND id=@order AND status='confirmed' FOR UPDATE",("order",order)))
                if(await cmd.ExecuteScalarAsync(ct) is null)return Fail(BillingOutcome.Conflict,"order_not_eligible");
            long total,version;string status;
            await using(var cmd=Sql("SELECT total_minor,version,status,currency FROM public.restaurant_bills WHERE "+scoped+" AND id=@bill FOR UPDATE"))
            await using(var rd=await cmd.ExecuteReaderAsync(ct)){
                if(!await rd.ReadAsync(ct))return Fail(BillingOutcome.NotFound,"bill_not_found");
                total=rd.GetInt64(0);version=rd.GetInt64(1);status=rd.GetString(2);
                if(rd.GetString(3)!="INR"||status is not ("issued" or "partially_paid")||version!=request.ExpectedVersion)return Fail(BillingOutcome.Conflict,"payment_state_conflict");
            }
            long paid;
            await using(var cmd=Sql("SELECT COALESCE(sum(amount_minor),0)::bigint FROM public.restaurant_bill_payments WHERE "+scoped+" AND bill_id=@bill"))
                paid=(long)(await cmd.ExecuteScalarAsync(ct))!;
            HospitalityOS.Application.Billing.PaymentPreferences preferences;
            await using(var cmd=Sql("SELECT payment_cash,payment_upi,payment_debit_card,payment_credit_card FROM public.tenants WHERE id=@tenant AND is_active"))
            await using(var rd=await cmd.ExecuteReaderAsync(ct)){
                if(!await rd.ReadAsync(ct))return Fail(BillingOutcome.Forbidden,"access_denied");
                preferences=new(rd.GetBoolean(0),rd.GetBoolean(1),rd.GetBoolean(2),rd.GetBoolean(3));
            }
            PaymentAmounts amounts;
            try{amounts=PaymentCalculator.Calculate(total,paid,request.Method,request.AmountMinor,request.CashTenderedMinor,preferences);}
            catch(ArgumentException){return Fail(BillingOutcome.Invalid,"invalid_payment_amount_or_method");}
            var next=checked(version+1);var paymentId=Guid.NewGuid();
            var nextStatus=amounts.RemainingMinor==0?"paid":"partially_paid";
            await using(var cmd=Sql("UPDATE public.restaurant_bills SET status=@nextStatus,version=@next WHERE "+scoped+" AND id=@bill AND version=@version AND status IN ('issued','partially_paid')",("nextStatus",nextStatus),("next",next),("version",version)))
                if(await cmd.ExecuteNonQueryAsync(ct)!=1)return Fail(BillingOutcome.Conflict,"payment_state_conflict");
            await using(var cmd=Sql("INSERT INTO public.restaurant_bill_events(bill_id,tenant_id,outlet_id,version,event_type,actor_id,operation_id) VALUES(@bill,@tenant,@outlet,@next,'payment_recorded',@actor,@op)",("next",next)))
                await cmd.ExecuteNonQueryAsync(ct);
            RecordedPayment result;
            await using(var cmd=Sql("INSERT INTO public.restaurant_bill_payments(id,bill_id,tenant_id,outlet_id,operation_id,request_hash,method,amount_minor,recorded_by,cash_tendered_minor,cash_change_minor,resulting_bill_version,remaining_minor) VALUES(@id,@bill,@tenant,@outlet,@op,@hash,@method,@amount,@actor,@tender,@change,@next,@remaining) RETURNING "+PaymentColumns,("id",paymentId),("hash",hash),("method",method),("amount",amounts.AmountMinor),("change",amounts.ChangeMinor),("next",next),("remaining",amounts.RemainingMinor))){
                cmd.Parameters.AddWithValue("tender",NpgsqlDbType.Bigint,(object?)amounts.CashTenderedMinor??DBNull.Value);
                await using var rd=await cmd.ExecuteReaderAsync(ct);
                if(!await rd.ReadAsync(ct))throw new InvalidOperationException("Payment insert missing");
                result=ReadPayment(rd);
            }
            await tx.CommitAsync(ct);return new(BillingOutcome.Created,result);
        }
        catch(LiveDiningAccessException){return Fail(BillingOutcome.Forbidden,"access_denied");}
        catch(PostgresException e) when(e.SqlState is PostgresErrorCodes.UniqueViolation or PostgresErrorCodes.SerializationFailure or PostgresErrorCodes.DeadlockDetected){return Fail(BillingOutcome.Conflict,"concurrent_change");}
        catch(NpgsqlException){return Fail(BillingOutcome.Unavailable,"billing_storage_unavailable");}
        catch(OverflowException){return Fail(BillingOutcome.Unavailable,"financial_bound_exceeded");}
        catch(InvalidOperationException){return Fail(BillingOutcome.Unavailable,"payment_record_unavailable");}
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
            if(currency!="INR"||paid>total||(status=="paid"&&paid!=total)||(status=="issued"&&paid!=0)||(status=="partially_paid"&&(paid<=0||paid>=total)))return new(BillingOutcome.Unavailable,ErrorCode:"payment_record_unavailable");
            return new(BillingOutcome.Success,new(billId,currency,status,version,total,paid,total-paid,payments));
        },ct);
}
