using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Configuration;

namespace HospitalityOS.Api.Controllers;

[ApiController, Authorize(Policy=PolicyNames.RequireTenant), RequireOutlet(AllowAssigned = true), RequirePermission(Permissions.BillingRead)]
[Route("api/tenants/current/billing/bills/{billId:guid}/payments")]
public sealed class BillPaymentsController(IBillPaymentRepository repository,ITenantContext tenant,IOutletContext outlet,ICurrentUserService user,IConfiguration configuration, Realtime.LiveTableNotifier notifier):ControllerBase
{
    private BillingScope? Scope()=>tenant.TenantId is Guid t&&outlet.OutletId is Guid o&&user.UserId is Guid u?new(t,o,u):null;
    private bool Enabled()=>new[]{"Orders:Enabled","Kot:Enabled","Billing:Enabled","Billing:PaymentsEnabled"}.All(k=>string.Equals(configuration[k],"true",StringComparison.OrdinalIgnoreCase));

    [HttpGet]
    public async Task<IActionResult> Ledger(Guid billId,CancellationToken ct)
    {
        if(Scope() is not {} scope)return Forbid();
        if(!Enabled())return Problem(statusCode:503,detail:"Payment recording is disabled.");
        if(billId==Guid.Empty)return Problem(statusCode:400,detail:"Invalid bill ID.");
        return Result(await repository.LedgerAsync(scope,billId,ct));
    }

    [HttpPost, RequirePermission(Permissions.PaymentsCollect)]
    public async Task<IActionResult> Record(Guid billId,PaymentInput input,CancellationToken ct)
    {
        if(Scope() is not {} scope)return Forbid();
        if(!Enabled())return Problem(statusCode:503,detail:"Payment recording is disabled.");
        PaymentMethod? method=input.Method switch {"cash"=>PaymentMethod.Cash,"upi"=>PaymentMethod.Upi,"debit_card"=>PaymentMethod.DebitCard,"credit_card"=>PaymentMethod.CreditCard,"other"=>PaymentMethod.Other,_=>null};
        if(billId==Guid.Empty||input.OperationId==Guid.Empty||input.ExpectedVersion is not long version||version<0||method is null||input.AmountMinor is not long amount||amount<=0||amount>BillingCalculator.MaximumMinor||
           (method==PaymentMethod.Cash?(input.CashTenderedMinor is not long tender||tender<amount||tender>BillingCalculator.MaximumMinor):input.CashTenderedMinor is not null))
            return Problem(statusCode:400,detail:"Provide a valid operation, bill version, payment method, amount and applicable cash tender.");
        var request=new RecordPaymentRequest(billId,input.OperationId,version,method.Value,amount,input.CashTenderedMinor,input.TipMinor??0,input.Note?.Trim());
        if(request.TipMinor is <0 or >BillingCalculator.MaximumMinor||!request.ValidNote)
            return Problem(statusCode:400,detail:"Provide a valid tip, and say in up to 40 characters what an Other payment was.");
        var result=await repository.RecordAsync(scope,request,ct);
        if(result.Outcome==BillingOutcome.Created) await notifier.BillingAfterCommitAsync(scope.TenantId,scope.OutletId);
        return Result(result);
    }

    private IActionResult Result<T>(BillingResult<T> result) where T:class
    {
        if(result.Outcome==BillingOutcome.Success)return Ok(result.Data);
        if(result.Outcome==BillingOutcome.Created)return StatusCode(201,result.Data);
        var status=result.Outcome switch {BillingOutcome.Invalid=>400,BillingOutcome.Forbidden=>403,BillingOutcome.NotFound=>404,BillingOutcome.Conflict=>409,_=>503};
        var detail=status switch {400=>"Payment amount or method is invalid.",403=>"Payment access denied.",404=>"Bill not found in the selected outlet.",409=>"Payment state changed or operation conflicts. Recover the same operation before retrying.",_=>"Payment outcome unavailable. Recover the same operation before retrying."};
        var problem=new ProblemDetails{Status=status,Detail=detail};
        problem.Extensions["errorCode"]=result.ErrorCode??"payment_unavailable";
        return StatusCode(status,problem);
    }
}
public sealed record PaymentInput(Guid OperationId,long? ExpectedVersion,string? Method,long? AmountMinor,long? CashTenderedMinor,long? TipMinor=null,string? Note=null);
