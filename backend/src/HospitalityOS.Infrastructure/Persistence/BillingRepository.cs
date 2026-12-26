using HospitalityOS.Domain.Constants;
using System.Data;
using System.Security.Cryptography;
using System.Text.Json;
using HospitalityOS.Application.Billing;
using HospitalityOS.Application.Abstractions.Tenancy;
using Microsoft.Extensions.Configuration;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed partial class BillingRepository(IConfiguration configuration) : IBillingRepository, IBillPaymentRepository, IBillReceiptRepository, IOrderSettlementRepository
{
    public async Task<BillingResult<BillPreview>> PreviewAsync(BillingScope scope, BillPreviewRequest request, CancellationToken ct)
    {
        BillingResult<BillPreview> Fail(BillingOutcome outcome,string code)=>new(outcome,ErrorCode:code);
        try
        {
            var connectionString = configuration.GetConnectionString("DefaultConnection");
            if (string.IsNullOrWhiteSpace(connectionString))
                return Fail(BillingOutcome.Unavailable, "billing_storage_unavailable");
            await using var c = new NpgsqlConnection(connectionString);
            await c.OpenAsync(ct);
            await using var tx=await c.BeginTransactionAsync(IsolationLevel.RepeatableRead,ct);
            await LiveDiningRepository.AuthorizeAll(c,tx,scope.TenantId,scope.OutletId,scope.ActorId,[Permissions.BillingRead,Permissions.BillingCheckout],ct);
            var result=await CalculatePreviewAsync(c,tx,scope,request,_=>{},ct);
            await tx.CommitAsync(ct);
            return result;
        }
        catch(LiveDiningAccessException){return Fail(BillingOutcome.Forbidden,"access_denied");}
        catch(ArgumentException){return Fail(BillingOutcome.Unavailable,"invalid_financial_policy_or_data");}
        catch(OverflowException){return Fail(BillingOutcome.Unavailable,"financial_bound_exceeded");}
        catch(PostgresException e) when(e.SqlState==PostgresErrorCodes.SerializationFailure || e.SqlState==PostgresErrorCodes.DeadlockDetected){return Fail(BillingOutcome.Conflict,"concurrent_change");}
        catch(NpgsqlException){return Fail(BillingOutcome.Unavailable,"billing_storage_unavailable");}
    }
    private async Task<BillingResult<BillPreview>> CalculatePreviewAsync(NpgsqlConnection c,NpgsqlTransaction tx,BillingScope scope,BillPreviewRequest request,Action<ReceiptPolicy> receiptCapture,CancellationToken ct)
    {
        BillingResult<BillPreview> Fail(BillingOutcome outcome,string code)=>new(outcome,ErrorCode:code);
        if(request.OrderId==Guid.Empty || request.ExpectedOrderVersion<0 || request.ItemDiscounts is null ||
           request.ItemDiscounts.Count>1000 || request.ItemDiscounts.Any(x=>x is null || x.Discount is null) ||
           request.ItemDiscounts.Select(x=>x.OrderItemId).Distinct().Count()!=request.ItemDiscounts.Count)
            return Fail(BillingOutcome.Invalid,"invalid_request");
        {
            NpgsqlCommand Sql(string sql)
            {
                var cmd=new NpgsqlCommand(sql,c,tx);
                cmd.Parameters.AddWithValue("tenant",scope.TenantId);
                cmd.Parameters.AddWithValue("outlet",scope.OutletId);
                cmd.Parameters.AddWithValue("order",request.OrderId);
                return cmd;
            }
            await using(var cmd=Sql("SELECT o.version,o.status,o.currency,s.closed_at IS NULL AND s.billing_mode='legacy' FROM public.restaurant_orders o JOIN public.dining_sessions s ON s.id=o.session_id AND s.tenant_id=o.tenant_id AND s.outlet_id=o.outlet_id WHERE o.id=@order AND o.tenant_id=@tenant AND o.outlet_id=@outlet"))
            await using(var rd=await cmd.ExecuteReaderAsync(ct))
            {
                if(!await rd.ReadAsync(ct)) return Fail(BillingOutcome.NotFound,"order_not_found");
                if(rd.GetInt64(0)!=request.ExpectedOrderVersion || rd.GetString(1)!="confirmed" || rd.GetString(2)!="INR" || !rd.GetBoolean(3))
                    return Fail(BillingOutcome.Conflict,"order_not_eligible");
            }
            await using(var cmd=Sql("SELECT EXISTS(SELECT 1 FROM public.restaurant_orders draft JOIN public.restaurant_orders billed ON billed.session_id=draft.session_id AND billed.tenant_id=draft.tenant_id AND billed.outlet_id=draft.outlet_id WHERE billed.id=@order AND billed.tenant_id=@tenant AND billed.outlet_id=@outlet AND draft.status='draft')"))
                if((bool)(await cmd.ExecuteScalarAsync(ct))!) return Fail(BillingOutcome.Conflict,"unsent_items");
            await using(var cmd=Sql("SELECT EXISTS(SELECT 1 FROM public.restaurant_bills WHERE order_id=@order AND tenant_id=@tenant AND outlet_id=@outlet) OR NOT EXISTS(SELECT 1 FROM public.restaurant_kot_tickets WHERE order_id=@order AND tenant_id=@tenant AND outlet_id=@outlet) OR EXISTS(SELECT 1 FROM public.restaurant_kot_tickets WHERE order_id=@order AND tenant_id=@tenant AND outlet_id=@outlet AND status<>'served') OR EXISTS(SELECT 1 FROM public.restaurant_order_items i WHERE i.order_id=@order AND i.tenant_id=@tenant AND i.outlet_id=@outlet AND NOT EXISTS(SELECT 1 FROM public.restaurant_kot_lines l WHERE l.order_item_id=i.id AND l.order_id=i.order_id AND l.tenant_id=i.tenant_id AND l.outlet_id=i.outlet_id))"))
                if((bool)(await cmd.ExecuteScalarAsync(ct))!) return Fail(BillingOutcome.Conflict,"bill_or_kitchen_not_eligible");
            var (hasDbPolicies, approvedDbPolicies) = await LoadDbTaxPoliciesAsync(c, tx, scope.TenantId, scope.OutletId, ct);
            var policySection=configuration.GetSection($"Billing:Policies:{scope.TenantId:D}:{scope.OutletId:D}");
            // Explicit opt-in policy; use DB outlet_tax_policies when configured, else appsettings Billing:Policies.
            if(!hasDbPolicies && !string.Equals(policySection["Approved"],"true",StringComparison.OrdinalIgnoreCase))
                return Fail(BillingOutcome.Unavailable,"tax_policy_unavailable");
            var requested=request.ItemDiscounts.ToDictionary(x=>x.OrderItemId,x=>x.Discount);
            var inputs=new List<CheckoutLine>();
            var snapshots=new Dictionary<Guid,(string Name,string? Variant,List<BillModifierSnapshot> Modifiers)>();
            long Minor(decimal amount)=>checked((long)(amount*100m));
            await using(var cmd=Sql("SELECT i.id,i.item_name,i.variant_name,i.quantity,i.unit_price,i.tax_category,COALESCE((SELECT jsonb_agg(jsonb_build_object('GroupName',m.group_name,'OptionName',m.option_name,'UnitMinor',(m.unit_price*100)::bigint) ORDER BY m.id) FROM public.restaurant_order_item_modifiers m WHERE m.order_item_id=i.id AND m.tenant_id=i.tenant_id AND m.outlet_id=i.outlet_id),'[]'::jsonb)::text FROM public.restaurant_order_items i WHERE i.order_id=@order AND i.tenant_id=@tenant AND i.outlet_id=@outlet AND i.voided_at IS NULL ORDER BY i.id LIMIT 1001"))
            await using(var rd=await cmd.ExecuteReaderAsync(ct))
            {
                while(await rd.ReadAsync(ct))
                {
                    var id=rd.GetGuid(0);
                    var rawCategory=rd.GetString(5);
                    if(rawCategory.Contains(':')) return Fail(BillingOutcome.Unavailable,"tax_policy_unavailable");
                    GstPolicy linePolicy;
                    if(hasDbPolicies)
                    {
                        var normalizedCategory=rawCategory.Trim().ToLowerInvariant();
                        if(!approvedDbPolicies.TryGetValue(normalizedCategory,out linePolicy!))
                            return Fail(BillingOutcome.Unavailable,"tax_policy_unavailable");
                    }
                    else if(ReadTaxPolicy(policySection,rawCategory) is not { } parsed)
                        return Fail(BillingOutcome.Unavailable,"tax_policy_unavailable");
                    else linePolicy=parsed;
                    var modifiers=JsonSerializer.Deserialize<List<BillModifierSnapshot>>(rd.GetString(6))!;
                    snapshots.Add(id,(rd.GetString(1),rd.IsDBNull(2)?null:rd.GetString(2),modifiers));
                    inputs.Add(new(new(id,Minor(rd.GetDecimal(4)),modifiers.Sum(x=>x.UnitMinor),rd.GetInt32(3),linePolicy),request.BillDiscount is not null));
                }
            }
            if(inputs.Count is <1 or >1000 || requested.Keys.Any(x=>!snapshots.ContainsKey(x))) return Fail(BillingOutcome.Invalid,"invalid_lines");
            if(requested.Count>0) return Fail(BillingOutcome.Invalid,"discount_policy_unavailable");
            DiscountRule? billDiscount=null;
            if(request.BillDiscount is { } requestedBill)
            {
                if(!Enum.IsDefined(requestedBill.Kind) || requestedBill.Value<=0 ||
                   (requestedBill.Kind==DiscountKind.Percentage && requestedBill.Value>10000))
                    return Fail(BillingOutcome.Invalid,"invalid_discount");
                billDiscount=new(requestedBill.Kind,requestedBill.Value);
            }
            var rules=await LoadRulesAsync(c,tx,scope.TenantId,ct);
            var result=CheckoutCalculator.Calculate(inputs,billDiscount,0,rules.Rounding);
            if(await DiscountBlockerAsync(c,tx,scope,rules,billDiscount,result,request.CouponCode,ct) is { } blocked)
                return Fail(BillingOutcome.Conflict,blocked);
            var discounts=result.Discounts.ToDictionary(x=>x.Id);
            var lines=result.Calculation.Lines.Select(x=>{
                var input=inputs.Single(i=>i.Item.Id==x.Id);
                var s=snapshots[x.Id];
                var applied=discounts[x.Id];
                return new BillLineSnapshot(x.Id,s.Name,s.Variant,input.Item.Quantity,input.Item.UnitMinor,input.Item.ModifierMinor,s.Modifiers,x.GrossMinor,applied.ItemMinor,applied.BillMinor,input.BillDiscountEligible,x.ServiceMinor,x.TaxableMinor,x.Components.Sum(t=>t.AmountMinor),x.TotalMinor,x.Policy,x.Components);
            }).ToArray();
            var totals=new BillTotals(result.EnteredSubtotalMinor,result.DiscountMinor,result.Calculation.ServiceMinor,result.Calculation.TaxableMinor,result.Calculation.TaxMinor,result.RoundingMinor,result.PayableMinor);
            var receipt=ReadReceiptPolicy(policySection);
            if(receipt is null && hasDbPolicies)
                receipt=await ReadDbReceiptPolicyAsync(c,tx,scope.TenantId,scope.OutletId,ct);
            if(receipt is null) return Fail(BillingOutcome.Unavailable,"receipt_policy_unavailable");
            try{receipt=await CaptureReceiptLayoutAsync(c,tx,scope.TenantId,scope.OutletId,receipt,ct);}
            catch(InvalidOperationException){return Fail(BillingOutcome.Unavailable,"receipt_policy_unavailable");}
            var fingerprint=Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new {scope,request.OrderId,request.ExpectedOrderVersion,CheckoutCalculator.CalculationVersion,totals,lines,receipt}))).ToLowerInvariant();
            receiptCapture(receipt);
            return new(BillingOutcome.Success,new(request.OrderId,request.ExpectedOrderVersion,"INR",CheckoutCalculator.CalculationVersion,fingerprint,totals,lines));
        }
    }


    private static GstPolicy? ReadTaxPolicy(IConfiguration policy, string category)
    {
        if (string.IsNullOrWhiteSpace(category) || category.Contains(':')) return null;
        var section = policy.GetSection("Categories:" + category);
        if (!Enum.TryParse<GstTreatment>(section["Treatment"], true, out var treatment) ||
            !Enum.TryParse<GstPriceMode>(section["PriceMode"], true, out var mode) ||
            !int.TryParse(section["CgstBps"], out var cg) || !int.TryParse(section["SgstBps"], out var sg) ||
            !int.TryParse(section["IgstBps"], out var ig)) return null;
        return new(treatment, mode, cg, sg, ig);
    }

}
