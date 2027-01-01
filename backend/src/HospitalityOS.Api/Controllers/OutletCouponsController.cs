using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace HospitalityOS.Api.Controllers;

/// <summary>Owners create, list and disable outlet coupons. Cashiers look a code up at billing time instead.</summary>
[ApiController]
[Authorize(Policy = PolicyNames.RequireTenant)]
[RequireOutlet(AllowAssigned = true)]
[Route("api/tenants/current/billing/coupons")]
[RequirePermission(Permissions.TenantManage)]
public sealed class OutletCouponsController(
    IOutletCouponRepository repository, ITenantContext tenant, IOutletContext outlet) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> List(CancellationToken ct)
    {
        if (tenant.TenantId is not Guid t || outlet.OutletId is not Guid o) return Forbid();
        return Ok(await repository.ListAsync(t, o, ct));
    }

    [HttpPost]
    public async Task<IActionResult> Create(CreateOutletCouponRequest request, CancellationToken ct)
    {
        if (tenant.TenantId is not Guid t || outlet.OutletId is not Guid o) return Forbid();
        if (request.Value is not long value || request.MinSubtotalMinor is not long min)
            return Problem(statusCode: 400, detail: "Enter the coupon amount and the minimum bill.");
        return Result(await repository.CreateAsync(t, o, new(request.Code ?? "", request.Kind ?? "", value, min), ct), created: true);
    }

    [HttpPost("{id:guid}/disable")]
    public async Task<IActionResult> Disable(Guid id, CancellationToken ct)
    {
        if (tenant.TenantId is not Guid t || outlet.OutletId is not Guid o) return Forbid();
        return Result(await repository.DisableAsync(t, o, id, ct), created: false);
    }

    private IActionResult Result(CouponWriteResult result, bool created) => result.Outcome switch
    {
        CouponWriteOutcome.Saved when created => StatusCode(201, result.Coupon),
        CouponWriteOutcome.Saved => Ok(result.Coupon),
        CouponWriteOutcome.Invalid => Problem(statusCode: 400, detail: "Enter a coupon code of 2 to 32 letters or digits, a percentage or rupee amount, and a minimum of zero or more."),
        CouponWriteOutcome.Duplicate => Problem(statusCode: 409, detail: "This outlet already has a coupon with that code."),
        CouponWriteOutcome.NotFound => Problem(statusCode: 404, detail: "That coupon was not found for this outlet."),
        _ => Problem(statusCode: 503, detail: "Coupons need a database update before they can be managed."),
    };
}

public sealed record CreateOutletCouponRequest(string? Code, string? Kind, long? Value, long? MinSubtotalMinor);
