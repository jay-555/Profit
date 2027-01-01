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

[ApiController, Authorize(Policy=PolicyNames.RequireTenant), RequireOutlet(AllowAssigned=true)]
[Route("api/tenants/current/billing/bills/{billId:guid}/payment-attempts")]
[RequirePermission(Permissions.BillingRead),RequirePermission(Permissions.PaymentsCollect)]
public sealed class PaymentAttemptsController(BillingRepository repo,ITenantContext tenant,IOutletContext outlet,
    ICurrentUserService user,IConfiguration config,RazorpayClient gateway,PaymentGateways gateways,CashfreeGateway cashfree,Realtime.LiveTableNotifier notifier):ControllerBase
{
    private BillingScope? Scope => tenant.TenantId is Guid t && outlet.OutletId is Guid o && user.UserId is Guid u
        ? new(t,o,u) : null;
    private bool Enabled => new[]{"Orders:Enabled","Kot:Enabled","Billing:Enabled","Billing:PaymentsEnabled"}
        .All(k=>string.Equals(config[k],"true",StringComparison.OrdinalIgnoreCase));

    [HttpGet]
    public async Task<IActionResult> Pending(Guid billId,CancellationToken ct)
    {
        if(Scope is not {} s) return Forbid();
        var pending=await repo.PendingAsync(s,billId,ct);
        return pending.Data is null ? Failure(pending.Outcome) : Ok(pending.Data);
    }

    [HttpPost]
    public async Task<IActionResult> Start(Guid billId,StartPayment input,CancellationToken ct)
    {
        if(Scope is not {} s) return Forbid();
        if(!Enabled) return Failure(BillingOutcome.Unavailable);
        CashfreeBinding? binding=null;
        if(input.Method=="gateway")
        {
            var policy=await repo.OutletPolicyAsync(s,false,null,ct);
            if(policy.Data is OutletCollection {Policy.Gateway:"cashfree"})
                binding=await cashfree.BindingAsync(s.TenantId,ct);
        }
        var result=await repo.StartAsync(s,billId,input,gateway.Access.Allows(s.TenantId)?gateway.Mode:null,gateway.Access.Fingerprint,ct,binding);
        if(result.Data is not {} item) return Failure(result.Outcome);
        if(result.Outcome==BillingOutcome.Created) await notifier.BillingAfterCommitAsync(s.TenantId,s.OutletId);
        if(item.Method!="gateway") return Ok(item);
        try
        {
            var checkout=await gateways.For(item.Provider).OpenAsync(item,s,result.Outcome==BillingOutcome.Created,ct,input.CustomerPhone);
            if(checkout is not null) return Ok(checkout);
            return Problem(statusCode:409,detail:"The order is unavailable or already paid. Refresh the payment ledger before collecting again.");
        }
        catch(Exception e) when(item.Provider=="cashfree" && !ct.IsCancellationRequested &&
            e is HttpRequestException or TaskCanceledException or System.Text.Json.JsonException)
        {
            return Problem(statusCode:503,detail:"Cashfree could not open Checkout. The amount is on hold while we check the order. Do not collect it again.");
        }
    }

    [HttpPost("{id:guid}/checkout-result")]
    public async Task<IActionResult> Checkout(Guid billId,Guid id,CheckoutReturn input,CancellationToken ct)
    {
        if(Scope is not {} s) return Forbid();
        var item=(await repo.PendingAsync(s,billId,ct)).Data?.SingleOrDefault(x=>x.Id==id);
        if(item is not { Method:"gateway", Status:"pending" }) return Conflict();
        var selected=gateways.For(item.Provider);
        if(!selected.ValidReturn(item,input)) return BadRequest();
        if(!await selected.ReconcileAsync(s,item,ct)) return Accepted();
        await notifier.BillingAfterCommitAsync(s.TenantId,s.OutletId);
        return Ok(new {confirmed=true});
    }

    [HttpPost("{id:guid}/confirm"),RequirePermission(Permissions.BillingSettle)]
    public Task<IActionResult> Confirm(Guid billId,Guid id,VerifyPayment input,CancellationToken ct)
        => Resolve(billId,id,input,false,ct);

    [HttpPost("{id:guid}/reject"),RequirePermission(Permissions.BillingSettle)]
    public Task<IActionResult> Reject(Guid billId,Guid id,VerifyPayment input,CancellationToken ct)
        => Resolve(billId,id,input,true,ct);

    private async Task<IActionResult> Resolve(Guid billId,Guid id,VerifyPayment input,bool reject,CancellationToken ct)
    {
        if(Scope is not {} s) return Forbid();
        if(!Enabled) return Failure(BillingOutcome.Unavailable);
        var result=await repo.VerifyManualAsync(s,billId,id,input,reject,ct);
        if(result.Data is null) return Failure(result.Outcome);
        if(result.Outcome==BillingOutcome.Created) await notifier.BillingAfterCommitAsync(s.TenantId,s.OutletId);
        return Ok(result.Data);
    }

    private IActionResult Failure(BillingOutcome outcome) => outcome switch
    {
        BillingOutcome.Forbidden => Forbid(),
        BillingOutcome.Invalid => Problem(statusCode:400,detail:"Check the enabled method, amount and merchant confirmation."),
        BillingOutcome.NotFound => NotFound(),
        BillingOutcome.Conflict => Problem(statusCode:409,detail:"Balance changed or reference already used. Refresh before taking more money."),
        _ => Problem(statusCode:503,detail:"Payment service unavailable. Check the ledger before retrying.")
    };
}

[ApiController,Authorize(Policy=PolicyNames.RequireTenant),RequireOutlet(AllowAssigned=true)]
[Route("api/tenants/current/payment-preferences/outlet"),RequirePermission(Permissions.TenantManage)]
public sealed class OutletPaymentsController(BillingRepository repo,ITenantContext tenant,IOutletContext outlet,
    ICurrentUserService user,PaymentGateways gateways,CashfreeGateway cashfree,ICashfreePartnerClient partner):ControllerBase
{
    [HttpGet]
    public Task<IActionResult> Read(CancellationToken ct)=>Policy(null,ct);
    [HttpPut]
    public Task<IActionResult> Save(OutletPaymentPolicy input,CancellationToken ct)=>Policy(input,ct);

    private async Task<IActionResult> Policy(OutletPaymentPolicy? input,CancellationToken ct)
    {
        if(tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        CashfreeBinding? binding=null;
        if(input is {Online:true,Inherit:false})
        {
            if(!input.Valid) return BadRequest();
            if(input.Gateway=="cashfree")
            {
                if(!await cashfree.StorageReadyAsync(ct))
                    return Problem(statusCode:409,detail:"Cashfree payment storage is not active. Existing payment settings are unchanged.");
                binding=await cashfree.BindingAsync(t,ct,allowNew:true);
                if(binding is null) return Problem(statusCode:409,detail:"Activate the Cashfree sandbox merchant before saving.");
                try
                {
                    var status=await partner.GetMerchantStatusAsync(binding.Merchant,ct);
                    status.RequireActive(binding.Merchant);
                }
                catch(CashfreeOnboardingException ex)
                {
                    return Problem(statusCode:ex.StatusCode,detail:ex.Message);
                }
            }
            else if(!await gateways.For(input.Gateway).ConnectedAsync(t,ct))
                return Problem(statusCode:409,detail:"Connect Razorpay before enabling online payments.");
        }
        var result=await repo.OutletPolicyAsync(new(t,o,u),true,input,ct,binding);
        if(input is null && result.Data is OutletCollection collection)
            return Ok(new {collection.Policy,collection.Available,collection.Cash,collection.Upi,collection.DebitCard,collection.CreditCard,
                cashfreeStorage=await cashfree.StorageReadyAsync(ct)});
        return result.Outcome switch
        {
            BillingOutcome.Success => Ok(result.Data),
            BillingOutcome.Forbidden => Forbid(),
            BillingOutcome.Invalid => Problem(statusCode:400,detail:"Choose a method and provide the receiving account or terminal label."),
            BillingOutcome.Conflict => Problem(statusCode:409,detail:"Settings changed. Reload the outlet before saving."),
            _ => Problem(statusCode:503,detail:"Outlet payment settings are unavailable.")
        };
    }
}
