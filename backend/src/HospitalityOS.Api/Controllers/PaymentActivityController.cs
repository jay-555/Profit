using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Infrastructure.Persistence;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Npgsql;

namespace HospitalityOS.Api.Controllers;

public sealed record RefundAction(string? Reference,bool Confirmed);

[ApiController,Authorize(Policy=PolicyNames.RequireTenant),RequireOutlet(AllowAssigned=true)]
[Route("api/tenants/current/billing"),RequirePermission(Permissions.BillingRead)]
public sealed class PaymentActivityController(ITenantContext tenant,IOutletContext outlet,ICurrentUserService user,
    RazorpayClient gateway,PaymentGateways gateways,CashfreeGateway cashfree,IConfiguration config):ControllerBase
{
    [HttpGet("transactions")]
    public Task<IActionResult> Outlet([FromQuery]int offset,CancellationToken ct)=>Transactions(false,offset,ct);

    [HttpGet("transactions/all"),RequirePermission(Permissions.TenantManage)]
    public Task<IActionResult> All([FromQuery]int offset,CancellationToken ct)=>Transactions(true,offset,ct);

    private async Task<IActionResult> Transactions(bool all,int offset,CancellationToken ct)
    {
        if(tenant.TenantId is not Guid t || outlet.OutletId is not Guid o) return Forbid();
        if(offset<0) return BadRequest();
        await using var c=gateway.Database();
        await c.OpenAsync(ct);
        await using var query=new NpgsqlCommand("""
            SELECT b.bill_number,p.outlet_id,p.method,p.amount_minor,p.recorded_at,
              COALESCE((SELECT sum(r.amount) FROM public.restaurant_payment_refunds r
                WHERE r.payment_id=p.id AND r.state='processed'),0)::bigint,
              COALESCE((SELECT sum(d.amount_minor) FROM public.restaurant_due_collections d
                WHERE d.due_payment_id=p.id),0)::bigint,
              CASE WHEN m.mode='cashfree_sandbox' THEN 'Cashfree' WHEN a.method='gateway' THEN 'Razorpay' WHEN p.method='cash' THEN 'Cash'
                   WHEN p.method='due' THEN 'Credit' WHEN a.id IS NULL THEN 'Legacy'
                   WHEN p.method IN ('credit_card','debit_card') THEN 'POS' ELSE 'Manual' END,
              p.tip_minor, p.id, b.id
            FROM public.restaurant_bill_payments p JOIN public.restaurant_bills b ON b.id=p.bill_id
            LEFT JOIN public.restaurant_payment_attempts a ON a.id=p.operation_id AND a.bill_id=p.bill_id
              AND a.tenant_id=p.tenant_id AND a.outlet_id=p.outlet_id AND a.status='confirmed'
            LEFT JOIN public.payment_connections m ON m.id=a.connection_id AND m.tenant_id=p.tenant_id
            WHERE p.tenant_id=@tenant AND (@all OR p.outlet_id=@outlet)
            ORDER BY p.recorded_at DESC,p.id LIMIT 30 OFFSET @offset
            """,c);
        query.Parameters.AddWithValue("tenant",t);
        query.Parameters.AddWithValue("outlet",o);
        query.Parameters.AddWithValue("all",all);
        query.Parameters.AddWithValue("offset",offset);
        List<object> rows=[];
        try
        {
            await using var r=await query.ExecuteReaderAsync(ct);
            while(await r.ReadAsync(ct))
            {
                var amount=r.GetInt64(3);
                var due=r.GetString(2)=="due"?amount-r.GetInt64(6):0;
                rows.Add(new {billNumber=r.GetString(0),outletId=r.GetGuid(1),method=r.GetString(2),amount,
                    recordedAt=r.GetDateTime(4),refunded=r.GetInt64(5),due,received=amount-due,channel=r.GetString(7),
                    tip=r.GetInt64(8),id=r.GetGuid(9),billId=r.GetGuid(10)});
            }
            return Ok(rows);
        }
        catch(PostgresException e) when(e.SqlState=="42P01"){return Problem(statusCode:503,detail:"Transaction reporting is not enabled yet.");}
    }

    [HttpPost("corrections/{id:guid}/execute-refund"),RequirePermission(Permissions.TenantManage),RequirePermission(Permissions.BillingSettle)]
    public async Task<IActionResult> Execute(Guid id,RefundAction action,CancellationToken ct)
    {
        if(tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        if(!config.GetValue<bool>("Billing:RefundExecutionEnabled")) return Problem(statusCode:503,detail:"Refund execution is disabled.");
        if(!action.Confirmed) return BadRequest();
        await using var c=gateway.Database();
        await c.OpenAsync(ct);
        await using var tx=await c.BeginTransactionAsync(ct);
        // Staff already gave this money back when they made the credit note, so it must not be paid out again.
        await using(var ready=new NpgsqlCommand("SELECT to_regclass('public.restaurant_sales_return_refunds') IS NOT NULL",c,tx))
            if(await ready.ExecuteScalarAsync(ct) is true)
            {
                await using var returned=new NpgsqlCommand("SELECT EXISTS(SELECT FROM public.restaurant_sales_return_refunds WHERE correction_id=@id)",c,tx);
                returned.Parameters.AddWithValue("id",id);
                if(await returned.ExecuteScalarAsync(ct) is true) return Problem(statusCode:409,detail:"This refund was already given back with a sales return.");
            }
        await using var cmd=new NpgsqlCommand("""
            SELECT p.id,x.amount_minor,a.connection_id,a.provider_payment,r.state,r.reference,a.provider_order,m.mode
            FROM public.restaurant_financial_corrections x
            JOIN public.restaurant_bill_payments p ON p.id=x.payment_id AND p.bill_id=x.bill_id
                AND p.tenant_id=x.tenant_id AND p.outlet_id=x.outlet_id
            LEFT JOIN public.restaurant_payment_attempts a ON a.id=p.operation_id AND a.bill_id=p.bill_id
                AND a.status='confirmed' AND a.tenant_id=x.tenant_id AND a.outlet_id=x.outlet_id
            LEFT JOIN public.payment_connections m ON m.id=a.connection_id AND m.tenant_id=p.tenant_id
            LEFT JOIN public.restaurant_payment_refunds r ON r.correction_id=x.id
            WHERE x.id=@id AND x.tenant_id=@t AND x.outlet_id=@o AND x.kind='refund'
                AND x.status='approved' AND x.execution_supported AND p.method<>'due'
                AND x.requested_by<>@actor
            FOR UPDATE OF x,p
            """,c,tx);
        cmd.Parameters.AddWithValue("t",t);
        cmd.Parameters.AddWithValue("o",o);
        cmd.Parameters.AddWithValue("actor",u);
        cmd.Parameters.AddWithValue("id",id);
        Guid payment;
        Guid? connection;
        string? original,order;
        bool isCashfree;
        long amount;
        await using(var r=await cmd.ExecuteReaderAsync(ct))
        {
            if(!await r.ReadAsync(ct)) return Problem(statusCode:409,detail:"Check the original payment, approval and refund permissions.");
            if(!r.IsDBNull(4)) return Ok(new {state=r.GetString(4)});
            payment=r.GetGuid(0);
            amount=r.GetInt64(1);
            connection=r.IsDBNull(2)?null:r.GetGuid(2);
            original=r.IsDBNull(3)?null:r.GetString(3);
            order=r.IsDBNull(6)?null:r.GetString(6);
            isCashfree=!r.IsDBNull(7) && r.GetString(7)=="cashfree_sandbox";
        }
        var reference=action.Reference?.Trim().ToUpperInvariant();
        if(connection is null && reference is not {Length:>=5 and <=64})
            return Problem(statusCode:400,detail:"A manual refund requires a payout reference.");
        if(connection.HasValue && ((!isCashfree && gateway.Mode is null) || order is null || original is null || !string.IsNullOrEmpty(reference)))
            return Problem(statusCode:400,detail:"Use the original gateway connection without a manual reference.");
        if(isCashfree && connection is Guid merchant)
        {
            var pinned=await cashfree.OriginalAsync(t,merchant,ct);
            if(pinned is null || await cashfree.BindingAsync(t,ct)!=pinned)
                return Problem(statusCode:409,detail:"Reconnect the original Cashfree test merchant first.");
        }
        else if(connection is Guid bound)
        {
            if(!gateway.Access.Allows(t)) return Forbid();
            await using var check=new NpgsqlCommand("""
                SELECT 1 FROM public.payment_connections
                WHERE id=@connection AND tenant_id=@tenant AND mode=@mode AND auth_type=@auth AND active
                  AND (@auth='oauth' OR merchant=@fingerprint) FOR SHARE
                """,c,tx);
            gateway.BindAccess(check);
            check.Parameters.AddWithValue("connection",bound);
            check.Parameters.AddWithValue("tenant",t);
            check.Parameters.AddWithValue("mode",gateway.Mode!);
            if(await check.ExecuteScalarAsync(ct) is null)
                return Problem(statusCode:409,detail:"Reconnect the original merchant before refunding this payment.");
        }
        cmd.CommandText="""
            INSERT INTO public.restaurant_payment_refunds(correction_id,payment_id,tenant_id,outlet_id,amount,actor,state,reference,processed_at)
            VALUES(@id,@payment,@t,@o,@amount,@actor,@state,@reference,CASE WHEN @state='processed' THEN now() END)
            ON CONFLICT DO NOTHING
            """;
        cmd.Parameters.AddWithValue("payment",payment);
        cmd.Parameters.AddWithValue("amount",amount);
        cmd.Parameters.AddWithValue("state",connection.HasValue?"submitted":"processed");
        cmd.Parameters.AddWithValue("reference",NpgsqlTypes.NpgsqlDbType.Text,connection.HasValue?DBNull.Value:reference!);
        if(await cmd.ExecuteNonQueryAsync(ct)!=1) return Conflict();
        await tx.CommitAsync(ct);
        if(connection is null) return Ok(new {state="processed"});

        // An uncertain remote result stays reserved. A retry must never issue another payout.
        var provider=gateways.For(isCashfree?"cashfree":"razorpay");
        var refund=new GatewayRefund(id,t,connection.Value,order!,original!,amount);
        RefundResult result;
        try { result=await provider.RefundAsync(refund,ct); }
        catch(Exception e) when (e is HttpRequestException or TaskCanceledException or System.Text.Json.JsonException)
        {
            return Accepted(new {state="submitted"});
        }
        var state=result.State;
        await using var finish=new NpgsqlCommand("""
            UPDATE public.restaurant_payment_refunds SET state=@state,reference=@ref, processed_at=CASE WHEN @state='processed' THEN now() END WHERE correction_id=@id AND state='submitted'
            """,c);
        finish.Parameters.AddWithValue("id",id);
        finish.Parameters.AddWithValue("state",state);
        finish.Parameters.AddWithValue("ref",NpgsqlTypes.NpgsqlDbType.Text,(object?)result.Reference??DBNull.Value);
        await finish.ExecuteNonQueryAsync(ct);
        return Ok(new {state});
    }
}
