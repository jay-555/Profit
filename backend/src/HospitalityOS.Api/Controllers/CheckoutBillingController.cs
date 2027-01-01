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
[Route("api/tenants/current/billing")]
public sealed class CheckoutBillingController(IBillingRepository repository, ITenantContext tenant, IOutletContext outlet, ICurrentUserService user, IConfiguration configuration, Realtime.LiveTableNotifier notifier):ControllerBase
{
    [HttpGet("bills")]
    [ResponseCache(NoStore=true,Location=ResponseCacheLocation.None)]
    public async Task<IActionResult> History(CancellationToken ct,string? number=null,DateTimeOffset? from=null,DateTimeOffset? to=null,string? status=null,int offset=0,int limit=50,string? phone=null)
    {
        if(tenant.TenantId is not Guid t||outlet.OutletId is not Guid o||user.UserId is not Guid u)return Forbid();
        if(!ReadsEnabled())return Problem(statusCode:503,detail:"Billing is disabled.");
        return ReadResult(await repository.HistoryAsync(new(t,o,u),number,from,to,status,offset,limit,ct,phone));
    }

    [HttpGet("orders/{orderId:guid}/bill")]
    [ResponseCache(NoStore=true,Location=ResponseCacheLocation.None)]
    public async Task<IActionResult> ByOrder(Guid orderId,CancellationToken ct, [FromQuery] bool optional = false)
    {
        if(tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        if(!ReadsEnabled()) return Problem(statusCode:503,detail:"Billing is disabled.");
        var result = await repository.ByOrderAsync(new(t,o,u),orderId,ct);
        // Checkout checks for an existing invoice before previewing a new one.
        if (optional && result is { Outcome: BillingOutcome.NotFound, ErrorCode: "bill_not_found" })
            return NoContent();
        return ReadResult(result);
    }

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
    private IActionResult ReadResult<T>(BillingResult<T> result) where T : class => result.Outcome switch
    {
        BillingOutcome.Success => Ok(result.Data),
        BillingOutcome.Forbidden => Problem(statusCode: 403, title: "Access denied", detail: "You do not have permission to access billing for this outlet."),
        BillingOutcome.Invalid => BillingProblem(400, result.ErrorCode),
        BillingOutcome.NotFound => BillingProblem(404, result.ErrorCode),
        _ => BillingProblem(503, result.ErrorCode)
    };

    [HttpPost("bills"), RequirePermission(Permissions.BillingCheckout)]
    public async Task<IActionResult> Issue(CheckoutIssueInput input, CancellationToken ct)
    {
        if (tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        if (new[] { "Orders:Enabled", "Kot:Enabled", "Billing:Enabled", "Billing:IssuanceEnabled" }.Any(key => !string.Equals(configuration[key], "true", StringComparison.OrdinalIgnoreCase)))
            return Problem(statusCode: 503, title: "Billing unavailable", detail: "Bill issuance is disabled.");
        if (input.Preview is null || input.Preview.ExpectedOrderVersion is null || input.Preview.ItemDiscounts is null || input.PreviewFingerprint is null)
            return Problem(statusCode: 400, title: "Invalid billing request", detail: "Provide complete order preview details, order version, and preview fingerprint.");
        var p = input.Preview;
        var result = await repository.IssueAsync(new(t, o, u), new(new(p.OrderId, p.ExpectedOrderVersion.Value, p.ItemDiscounts, p.BillDiscount, p.CouponCode), input.OperationId, input.PreviewFingerprint), ct);
        if(result.Outcome==BillingOutcome.Created) await notifier.BillingAfterCommitAsync(t,o);
        return result.Outcome switch
        {
            BillingOutcome.Created => StatusCode(201, result.Data),
            BillingOutcome.Success => Ok(result.Data),
            BillingOutcome.Forbidden => Problem(statusCode: 403, title: "Access denied", detail: "You do not have permission to issue bills for this outlet."),
            BillingOutcome.Invalid => BillingProblem(400, result.ErrorCode),
            BillingOutcome.NotFound => BillingProblem(404, result.ErrorCode),
            BillingOutcome.Conflict => BillingProblem(409, result.ErrorCode),
            _ => BillingProblem(503, result.ErrorCode)
        };
    }

    [HttpPost("preview"), RequirePermission(Permissions.BillingCheckout)]
    public async Task<IActionResult> Preview(CheckoutPreviewInput input, CancellationToken ct)
    {
        if (tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        if (new[] { "Orders:Enabled", "Kot:Enabled", "Billing:Enabled" }.Any(key => !string.Equals(configuration[key], "true", StringComparison.OrdinalIgnoreCase)))
            return Problem(statusCode: 503, title: "Billing unavailable", detail: "Checkout is disabled.");
        if (input.ExpectedOrderVersion is null || input.ItemDiscounts is null)
            return Problem(statusCode: 400, title: "Invalid preview request", detail: "Order version and discount items are required.");
        var result = await repository.PreviewAsync(new(t, o, u), new(input.OrderId, input.ExpectedOrderVersion.Value, input.ItemDiscounts, input.BillDiscount, input.CouponCode), ct);
        return result.Outcome switch
        {
            BillingOutcome.Success => Ok(result.Data),
            BillingOutcome.Forbidden => Problem(statusCode: 403, title: "Access denied", detail: "You do not have permission to preview bills for this outlet."),
            BillingOutcome.Invalid => BillingProblem(400, result.ErrorCode),
            BillingOutcome.NotFound => BillingProblem(404, result.ErrorCode),
            BillingOutcome.Conflict => BillingProblem(409, result.ErrorCode),
            _ => BillingProblem(503, result.ErrorCode)
        };
    }

    private ObjectResult BillingProblem(int statusCode, string? errorCode)
    {
        var (title, detail) = errorCode switch
        {
            "order_not_found" => ("Order not found", "The order could not be found in the selected outlet."),
            "bill_not_found" => ("Bill not found", "The requested bill could not be found in the selected outlet."),
            "discount_over_limit" => ("Discount above your limit", "This discount is more than the owner allows a cashier to give. Remove the coupon, or ask the owner or someone with discount rights to bill this order."),
            "order_not_eligible" => ("Order not ready for billing", "The order changed, is not confirmed, or its visit is closed. Refresh and retry."),
            "bill_or_kitchen_not_eligible" => ("Kitchen or billing state conflict", "All order items must be dispatched and served in the kitchen before billing, and no bill may already exist."),
            "tax_policy_unavailable" => ("Billing tax policy missing", "GST and pricing policies are not configured for this outlet or item tax category."),
            "discount_policy_unavailable" => ("Discounts unavailable", "Item discounts are not enabled for this outlet."),
            "invalid_discount" => ("Invalid discount", "Enter a valid bill discount."),
            "unsent_items" => ("Unsent items", "Send or discard unsent items before settling this bill."),
            "invalid_financial_policy_or_data" => ("Invalid financial policy", "Outlet tax configuration or item prices contain invalid values."),
            "financial_bound_exceeded" => ("Amount limit exceeded", "Calculated order totals exceed supported billing bounds."),
            "invalid_lines" => ("Invalid bill items", "One or more bill items do not match the current order."),
            "invalid_request" or "invalid_issue_request" => ("Invalid billing request", "Provide valid order, version, and operation identifiers."),
            "invalid_bill_id" => ("Invalid bill ID", "Provide a valid bill identifier."),
            "invalid_history_filter" => ("Invalid invoice filters", "Provide a valid invoice number, date range, status and page size."),
            "invalid_pagination" => ("Invalid page parameters", "Provide a non-negative offset and a limit between 1 and 100."),
            "operation_conflict" => ("Duplicate operation conflict", "This billing operation ID was already used with different details."),
            "preview_mismatch" or "fingerprint_mismatch" or "stale_preview" => ("Order changed since preview", "Order items or totals changed after preview. Refresh the bill preview before issuing."),
            "concurrent_change" => ("Concurrent update conflict", "Another checkout or order update occurred at the same time. Refresh and retry."),
            "replay_unavailable" or "snapshot_unavailable" or "issuance_unavailable" => ("Billing record unavailable", "The issued bill snapshot could not be loaded right now. Refresh and try again."),
            "billing_storage_unavailable" => ("Billing database unavailable", "Billing records could not be loaded or saved right now. Please try again."),
            _ => ("Billing error", string.IsNullOrWhiteSpace(errorCode) ? "Billing request failed." : errorCode)
        };

        var problem = new ProblemDetails
        {
            Status = statusCode,
            Title = title,
            Detail = detail,
            Instance = HttpContext?.Request.Path
        };
        if (!string.IsNullOrWhiteSpace(errorCode))
        {
            problem.Extensions["errorCode"] = errorCode;
        }

        return StatusCode(statusCode, problem);
    }
}
public sealed record CheckoutPreviewInput(Guid OrderId,long? ExpectedOrderVersion,IReadOnlyList<RequestedItemDiscount>? ItemDiscounts,RequestedDiscount? BillDiscount,string? CouponCode = null);

public sealed record CheckoutIssueInput(CheckoutPreviewInput? Preview,Guid OperationId,string? PreviewFingerprint);
