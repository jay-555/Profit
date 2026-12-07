using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Configuration;

namespace HospitalityOS.Api.Controllers;

[ApiController, Authorize(Policy=PolicyNames.RequireTenant), RequireOutlet, RequirePermission(Permissions.TenantManage)]
[Route("api/tenants/current/billing")]
public sealed class CheckoutBillingController(IBillingRepository repository, ITenantContext tenant, IOutletContext outlet, ICurrentUserService user, IConfiguration configuration):ControllerBase
{
    [HttpGet("bills/{billId:guid}")]
    public async Task<IActionResult> Detail(Guid billId,CancellationToken ct)
    {
        if(tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        if(!ReadsEnabled()) return Problem(statusCode:503,detail:"Billing is disabled.");
        return ReadResult(await repository.DetailAsync(new(t,o,u),billId,ct));
    }

    [HttpGet("bills/{billId:guid}/events")]
    public async Task<IActionResult> Events(Guid billId,CancellationToken ct,int offset=0,int limit=50)
    {
        if(tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        if(!ReadsEnabled()) return Problem(statusCode:503,detail:"Billing is disabled.");
        return ReadResult(await repository.EventsAsync(new(t,o,u),billId,offset,limit,ct));
    }

    private bool ReadsEnabled()=>new[]{"Orders:Enabled","Kot:Enabled","Billing:Enabled"}.All(key=>string.Equals(configuration[key],"true",StringComparison.OrdinalIgnoreCase));
    private IActionResult ReadResult<T>(BillingResult<T> result) where T:class => result.Outcome switch
    {
        BillingOutcome.Success=>Ok(result.Data),
        BillingOutcome.Forbidden=>Forbid(),
        BillingOutcome.Invalid=>Problem(statusCode:400,detail:result.ErrorCode),
        BillingOutcome.NotFound=>Problem(statusCode:404,detail:result.ErrorCode),
        _=>Problem(statusCode:503,detail:result.ErrorCode)
    };

    [HttpPost("bills")]
    public async Task<IActionResult> Issue(CheckoutIssueInput input,CancellationToken ct)
    {
        if(tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        if(new[]{"Orders:Enabled","Kot:Enabled","Billing:Enabled","Billing:IssuanceEnabled"}.Any(key=>!string.Equals(configuration[key],"true",StringComparison.OrdinalIgnoreCase)))
            return Problem(statusCode:503,detail:"Bill issuance is disabled.");
        if(input.Preview is null || input.Preview.ExpectedOrderVersion is null || input.Preview.ItemDiscounts is null || input.PreviewFingerprint is null) return BadRequest();
        var p=input.Preview;
        var result=await repository.IssueAsync(new(t,o,u),new(new(p.OrderId,p.ExpectedOrderVersion.Value,p.ItemDiscounts,p.BillDiscount),input.OperationId,input.PreviewFingerprint),ct);
        return result.Outcome switch
        {
            BillingOutcome.Created=>StatusCode(201,result.Data),
            BillingOutcome.Success=>Ok(result.Data),
            BillingOutcome.Forbidden=>Forbid(),
            BillingOutcome.Invalid=>Problem(statusCode:400,detail:result.ErrorCode),
            BillingOutcome.NotFound=>Problem(statusCode:404,detail:result.ErrorCode),
            BillingOutcome.Conflict=>Problem(statusCode:409,detail:result.ErrorCode),
            _=>Problem(statusCode:503,detail:result.ErrorCode)
        };
    }

    [HttpPost("preview")]
    public async Task<IActionResult> Preview(CheckoutPreviewInput input,CancellationToken ct)
    {
        if(tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        if(new[]{"Orders:Enabled","Kot:Enabled","Billing:Enabled"}.Any(key=>!string.Equals(configuration[key],"true",StringComparison.OrdinalIgnoreCase)))
            return Problem(statusCode:503,detail:"Checkout is disabled.");
        if(input.ExpectedOrderVersion is null || input.ItemDiscounts is null) return BadRequest();
        var result=await repository.PreviewAsync(new(t,o,u),new(input.OrderId,input.ExpectedOrderVersion.Value,input.ItemDiscounts,input.BillDiscount),ct);
        return result.Outcome switch
        {
            BillingOutcome.Success=>Ok(result.Data),
            BillingOutcome.Forbidden=>Forbid(),
            BillingOutcome.Invalid=>Problem(statusCode:400,detail:result.ErrorCode),
            BillingOutcome.NotFound=>Problem(statusCode:404,detail:result.ErrorCode),
            BillingOutcome.Conflict=>Problem(statusCode:409,detail:result.ErrorCode),
            _=>Problem(statusCode:503,detail:result.ErrorCode)
        };
    }
}
public sealed record CheckoutPreviewInput(Guid OrderId,long? ExpectedOrderVersion,IReadOnlyList<RequestedItemDiscount>? ItemDiscounts,RequestedDiscount? BillDiscount);

public sealed record CheckoutIssueInput(CheckoutPreviewInput? Preview,Guid OperationId,string? PreviewFingerprint);
