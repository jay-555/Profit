using HospitalityOS.Domain.Constants;
using System.Data;
using System.Security.Cryptography;
using System.Text.Json;
using HospitalityOS.Application.Billing;
using HospitalityOS.Application.Abstractions.Tenancy;
using Microsoft.Extensions.Configuration;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed partial class BillingRepository
{
    public async Task<BillingResult<IssuedBill>> IssueAsync(BillingScope scope,BillIssueRequest request,CancellationToken ct)
    {
        BillingResult<IssuedBill> Fail(BillingOutcome outcome,string code)=>new(outcome,ErrorCode:code);
        if(request.Preview is null || request.OperationId==Guid.Empty || request.Preview.OrderId==Guid.Empty ||
           request.Preview.ExpectedOrderVersion<0 || request.Preview.ItemDiscounts is null ||
           request.Preview.ItemDiscounts.Count!=0 ||
           request.PreviewFingerprint is not {Length:64} || !request.PreviewFingerprint.All(c=>char.IsAsciiHexDigitLower(c)))
            return Fail(BillingOutcome.Invalid,"invalid_issue_request");
        var hash=Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new {scope,request}))).ToLowerInvariant();
        try
        {
            var connectionString = configuration.GetConnectionString("DefaultConnection");
            if (string.IsNullOrWhiteSpace(connectionString))
                return Fail(BillingOutcome.Unavailable, "billing_storage_unavailable");
            await using var c = new NpgsqlConnection(connectionString);
            await c.OpenAsync(ct);
            await using var tx=await c.BeginTransactionAsync(IsolationLevel.ReadCommitted,ct);
            await LiveDiningRepository.AuthorizeAll(c,tx,scope.TenantId,scope.OutletId,scope.ActorId,[Permissions.BillingRead,Permissions.BillingCheckout],ct);
            await LiveDiningRepository.LockOutlet(c,tx,scope.TenantId,scope.OutletId,scope.ActorId,ct);
            NpgsqlCommand Sql(string sql,params (string Name,object Value)[] args)
            {
                var cmd=new NpgsqlCommand(sql,c,tx);
                cmd.Parameters.AddWithValue("tenant",scope.TenantId);
                cmd.Parameters.AddWithValue("outlet",scope.OutletId);
                foreach(var a in args) cmd.Parameters.AddWithValue(a.Name,a.Value);
                return cmd;
            }
            await using(var cmd=Sql("SELECT request_hash,issued_by,policy_snapshot->>'IssuedResult' FROM public.restaurant_bills WHERE tenant_id=@tenant AND outlet_id=@outlet AND operation_id=@op",("op",request.OperationId)))
            await using(var rd=await cmd.ExecuteReaderAsync(ct))
            {
                if(await rd.ReadAsync(ct))
                {
                    if(rd.GetString(0)!=hash || rd.GetGuid(1)!=scope.ActorId) return Fail(BillingOutcome.Conflict,"operation_conflict");
                    if(rd.IsDBNull(2)) return Fail(BillingOutcome.Unavailable,"replay_unavailable");
                    var prior=JsonSerializer.Deserialize<IssuedBill>(rd.GetString(2));
                    return prior is null?Fail(BillingOutcome.Unavailable,"replay_unavailable"):new(BillingOutcome.Success,prior);
                }
            }
            Guid session;
            await using(var cmd=Sql("SELECT session_id FROM public.restaurant_orders WHERE id=@order AND tenant_id=@tenant AND outlet_id=@outlet FOR UPDATE",("order",request.Preview.OrderId)))
            {
                if(await cmd.ExecuteScalarAsync(ct) is not Guid found) return Fail(BillingOutcome.NotFound,"order_not_found");
                session=found;
            }
            if(await LiveDiningRepository.CustomerRequiredAsync(c,tx,scope.TenantId,scope.OutletId,session,ct))
                return Fail(BillingOutcome.Conflict,"customer_required");
            ReceiptPolicy? receipt=null;
            var calculated=await CalculatePreviewAsync(c,tx,scope,request.Preview,r=>receipt=r,ct);
            if(calculated.Outcome!=BillingOutcome.Success || calculated.Data is null || receipt is null)
                return Fail(calculated.Outcome,calculated.ErrorCode??"preview_failed");
            var p=calculated.Data;
            if(p.PreviewFingerprint!=request.PreviewFingerprint) return Fail(BillingOutcome.Conflict,"stale_preview");
            var number=await AllocateNumberAsync(c,tx,scope.TenantId,scope.OutletId,receipt.Series,ct);
            var id=Guid.NewGuid();
            var issued=new IssuedBill(id,p.OrderId,p.OrderVersion,number,p.Currency,"issued",0,p.CalculationVersion,p.Totals,p.Lines,scope.ActorId,DateTimeOffset.UtcNow);
            var t=p.Totals;
            await using(var cmd=Sql("""
                INSERT INTO public.restaurant_bills(id,tenant_id,outlet_id,order_id,order_version,currency,bill_number,operation_id,request_hash,calculation_version,policy_snapshot,receipt_snapshot,subtotal_minor,discount_minor,service_minor,taxable_minor,tax_minor,rounding_minor,total_minor,issued_by,issued_at)
                VALUES(@id,@tenant,@outlet,@order,@version,'INR',@number,@op,@hash,@calc,CAST(@policy AS jsonb),CAST(@receipt AS jsonb),@subtotal,@discount,@service,@taxable,@tax,@rounding,@total,@actor,@at)
                """,("id",id),("order",p.OrderId),("version",p.OrderVersion),("number",number),("op",request.OperationId),("hash",hash),("calc",p.CalculationVersion),("policy",JsonSerializer.Serialize(new {IssuedResult=issued,PreviewFingerprint=p.PreviewFingerprint})),("receipt",JsonSerializer.Serialize(receipt)),("subtotal",t.SubtotalMinor),("discount",t.DiscountMinor),("service",t.ServiceMinor),("taxable",t.TaxableMinor),("tax",t.TaxMinor),("rounding",t.RoundingMinor),("total",t.TotalMinor),("actor",scope.ActorId),("at",issued.IssuedAt)))
                await cmd.ExecuteNonQueryAsync(ct);
            await WriteInvoiceLinesAsync(tx, scope, id, request.OperationId,
                p.Lines.Select(line => new SessionBillLine(p.OrderId, line)), ct);
            await tx.CommitAsync(ct);
            return new(BillingOutcome.Created,issued);
        }
        catch(LiveDiningAccessException){return Fail(BillingOutcome.Forbidden,"access_denied");}
        catch(PostgresException e) when(e.SqlState is PostgresErrorCodes.UniqueViolation or PostgresErrorCodes.SerializationFailure or PostgresErrorCodes.DeadlockDetected){return Fail(BillingOutcome.Conflict,"concurrent_change");}
        catch(NpgsqlException){return Fail(BillingOutcome.Unavailable,"billing_storage_unavailable");}
        catch(ArgumentException){return Fail(BillingOutcome.Unavailable,"invalid_financial_policy_or_data");}
        catch(OverflowException){return Fail(BillingOutcome.Unavailable,"financial_bound_exceeded");}
        catch(InvalidOperationException){return Fail(BillingOutcome.Unavailable,"issuance_unavailable");}
        catch(JsonException){return Fail(BillingOutcome.Unavailable,"snapshot_unavailable");}
    }

    private static async Task WriteInvoiceLinesAsync(NpgsqlTransaction tx, BillingScope scope, Guid id,
        Guid operationId, IEnumerable<SessionBillLine> lines, CancellationToken ct)
    {
        NpgsqlCommand Sql(string sql, params (string Name, object Value)[] args)
        {
            var cmd = ScopedCommand(tx, scope, sql);
            foreach (var a in args) cmd.Parameters.AddWithValue(a.Name, a.Value);
            return cmd;
        }
        foreach(var (orderId,l) in lines)
        {
            var lineId=Guid.NewGuid();
            var treatment=l.Policy.Treatment switch {GstTreatment.IntraState=>"intra_state",GstTreatment.InterState=>"inter_state",GstTreatment.ZeroRated=>"zero_rated",_=>"exempt"};
            await using(var cmd=Sql("""
                INSERT INTO public.restaurant_bill_lines(id,bill_id,order_id,order_item_id,tenant_id,outlet_id,item_name,variant_name,modifiers,quantity,unit_minor,modifier_minor,gross_minor,item_discount_minor,bill_discount_minor,bill_discount_eligible,service_minor,taxable_minor,tax_minor,total_minor,price_mode,treatment,sold_quantity,split_share)
                VALUES(@id,@bill,@order,@item,@tenant,@outlet,@name,@variant,CAST(@modifiers AS jsonb),@qty,@unit,@modifier,@gross,@itemdiscount,@billdiscount,@eligible,@service,@taxable,@tax,@total,@mode,@treatment,@sold,@share)
                """,("id",lineId),("bill",id),("order",orderId),("item",l.OrderItemId),("name",l.ItemName),("variant",(object?)l.VariantName??DBNull.Value),("modifiers",JsonSerializer.Serialize(l.Modifiers)),("qty",l.Quantity),("unit",l.UnitMinor),("modifier",l.ModifierMinor),("gross",l.GrossMinor),("itemdiscount",l.ItemDiscountMinor),("billdiscount",l.BillDiscountMinor),("eligible",l.BillDiscountEligible),("service",l.ServiceMinor),("taxable",l.TaxableMinor),("tax",l.TaxMinor),("total",l.TotalMinor),("mode",l.Policy.PriceMode==GstPriceMode.Inclusive?"inclusive":"exclusive"),("treatment",treatment),("sold",l.SoldQuantity??l.Quantity),("share",l.SplitShare)))
                await cmd.ExecuteNonQueryAsync(ct);
            foreach(var component in l.TaxComponents)
            {
                await using var cmd=Sql("INSERT INTO public.restaurant_bill_tax_components(bill_line_id,bill_id,tenant_id,outlet_id,code,rate_bps,amount_minor) VALUES(@line,@bill,@tenant,@outlet,@code,@rate,@amount)",("line",lineId),("bill",id),("code",component.Code),("rate",component.RateBps),("amount",component.AmountMinor));
                await cmd.ExecuteNonQueryAsync(ct);
            }
        }
        await using(var cmd=Sql("INSERT INTO public.restaurant_bill_events(bill_id,tenant_id,outlet_id,version,event_type,actor_id,operation_id) VALUES(@bill,@tenant,@outlet,0,'issued',@actor,@op)",("bill",id),("actor",scope.ActorId),("op",operationId)))
            await cmd.ExecuteNonQueryAsync(ct);
    }
}
