using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Services;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace HospitalityOS.Api.Controllers;

[ApiController]
[Route("api/tenants/current/receipt-preferences")]
[Authorize(Policy = PolicyNames.RequireTenant)]
public sealed class ReceiptPreferencesController(ReceiptPreferencesService service, ITenantContext tenantContext) : ControllerBase
{
    [HttpGet]
    [RequirePermission(Permissions.TenantManage)]
    public async Task<IActionResult> Get(CancellationToken ct)
    {
        var value = await service.GetAsync(tenantContext.TenantId!.Value, ct);
        return value is null ? NotFound() : Ok(value);
    }
    [HttpPut]
    [RequirePermission(Permissions.TenantManage)]
    public async Task<IActionResult> Save([FromBody] ReceiptPreferencesRequest request, CancellationToken ct)
    {
        if (request.PaperWidth is null || request.Footer is null || request.ShowPayment is null)
            return Problem(statusCode: 400, detail: "Provide all receipt preferences.");
        try
        {
            var value = await service.SaveAsync(tenantContext.TenantId!.Value, new(
                request.PaperWidth.Value, request.Footer, request.ShowPayment.Value,
                request.ShowGstin, request.ShowFssai, request.ShowAddress, request.ShowPhone, request.ShowLegalName,
                request.Header, request.HeaderAlign, request.TextSize, request.ShowItemRate, request.ShowModifiers, request.ShowItemTax,
                request.ShowCustomer, request.ShowDeliveryAddress, request.ShowWaiter), ct);
            return value is null ? NotFound() : Ok(value);
        }
        catch (ArgumentException error) { return Problem(statusCode: 400, detail: error.Message); }
        catch (InvalidOperationException) { return Problem(statusCode: 409, detail: "Bill layout settings are not set up in this database yet."); }
    }
}
public sealed record ReceiptPreferencesRequest(
    int? PaperWidth,
    string? Footer,
    bool? ShowPayment,
    bool? ShowGstin = null,
    bool? ShowFssai = null,
    bool? ShowAddress = null,
    bool? ShowPhone = null,
    bool? ShowLegalName = null,
    string? Header = null,
    string? HeaderAlign = null,
    string? TextSize = null,
    bool? ShowItemRate = null,
    bool? ShowModifiers = null,
    bool? ShowItemTax = null,
    bool? ShowCustomer = null,
    bool? ShowDeliveryAddress = null,
    bool? ShowWaiter = null);
