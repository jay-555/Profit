using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Audit;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Npgsql;

namespace HospitalityOS.Api.Controllers;

/// <summary>CRM: the Customers page. Customers belong to the restaurant; the outlet header is only used to check access.</summary>
[ApiController, Authorize(Policy = PolicyNames.RequireTenant), RequireOutlet(AllowAssigned = true)]
[Route("api/tenants/current/customers")]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class CustomersController(ICustomerRepository repository, ITenantContext tenant, IOutletContext outlet, ICurrentUserService user,
    IAuditLogRepository audit, ILogger<CustomersController> logger) : ControllerBase
{
    [HttpGet] [RequirePermission(Permissions.CustomersRead)]
    public Task<IActionResult> List(CancellationToken ct, string? q = null, Guid? tag = null, int offset = 0, int limit = 25)
        => Run((t, o, u) => repository.ListAsync(t, o, u, q, tag, offset, limit, ct));

    [HttpGet("{id:guid}")] [RequirePermission(Permissions.CustomersRead)]
    public async Task<IActionResult> Profile(Guid id, CancellationToken ct)
    {
        var result = await Run((t, o, u) => repository.ProfileAsync(t, o, u, id, ct));
        if (result is OkObjectResult && tenant.TenantId is Guid t && outlet.OutletId is Guid o && user.UserId is Guid u)
        {
            try { await audit.RecordCustomerViewedAsync(t, o, u, id, ct); }
            // A guest is waiting at the counter; not being able to note the view must not hide the profile.
            catch (NpgsqlException error) { logger.LogError(error, "Opening a customer profile was not recorded in the activity log."); }
        }
        return result;
    }

    [HttpGet("{id:guid}/bills")] [RequirePermission(Permissions.CustomersRead)]
    public Task<IActionResult> Bills(Guid id, CancellationToken ct, int offset = 0, int limit = 20)
        => Run((t, o, u) => repository.BillsAsync(t, o, u, id, offset, limit, ct));

    [HttpGet("{id:guid}/points")] [RequirePermission(Permissions.CustomersRead)]
    public Task<IActionResult> Points(Guid id, CancellationToken ct, int offset = 0, int limit = 20)
        => Run((t, o, u) => repository.PointsAsync(t, o, u, id, offset, limit, ct));

    [HttpPatch("{id:guid}")] [RequirePermission(Permissions.CustomersManage)]
    public Task<IActionResult> Update(Guid id, CustomerUpdate request, CancellationToken ct)
        => Run((t, o, u) => repository.UpdateAsync(t, o, u, id, request, ct));

    [HttpPut("{id:guid}/tags")] [RequirePermission(Permissions.CustomersManage)]
    public Task<IActionResult> SetTags(Guid id, CustomerTagsUpdate request, CancellationToken ct)
        => Run((t, o, u) => repository.SetTagsAsync(t, o, u, id, request, ct));

    [HttpGet("~/api/tenants/current/customer-tags")] [RequirePermission(Permissions.CustomersRead)]
    public Task<IActionResult> Tags(CancellationToken ct)
        => Run((t, o, u) => repository.TagsAsync(t, o, u, ct));

    [HttpPost("~/api/tenants/current/customer-tags")] [RequirePermission(Permissions.CustomersManage)]
    public Task<IActionResult> CreateTag(CustomerTagInput request, CancellationToken ct)
        => Run((t, o, u) => repository.CreateTagAsync(t, o, u, request, ct));

    [HttpPatch("~/api/tenants/current/customer-tags/{tagId:guid}")] [RequirePermission(Permissions.CustomersManage)]
    public Task<IActionResult> UpdateTag(Guid tagId, CustomerTagInput request, CancellationToken ct)
        => Run((t, o, u) => repository.UpdateTagAsync(t, o, u, tagId, request, ct));

    [HttpPut("~/api/tenants/current/customer-tags/{tagId:guid}/discount")] [RequirePermission(Permissions.TenantManage)]
    public Task<IActionResult> SetTagDiscount(Guid tagId, CustomerTagDiscount request, CancellationToken ct)
        => Run((t, o, u) => repository.SetTagDiscountAsync(t, o, u, tagId, request, ct));

    [HttpDelete("~/api/tenants/current/customer-tags/{tagId:guid}")] [RequirePermission(Permissions.CustomersManage)]
    public async Task<IActionResult> DeleteTag(Guid tagId, CancellationToken ct)
    {
        var result = await Run((t, o, u) => repository.DeleteTagAsync(t, o, u, tagId, ct));
        return result is OkObjectResult ? NoContent() : result;
    }

    [HttpPut("{id:guid}/consent")] [RequirePermission(Permissions.CustomersManage)]
    public Task<IActionResult> SetConsent(Guid id, CustomerConsentUpdate request, CancellationToken ct)
        => Run((t, o, u) => repository.SetConsentAsync(t, o, u, id, request, ct));

    [HttpPut("{id:guid}/business")] [RequirePermission(Permissions.CustomersManage)]
    public Task<IActionResult> SetBusiness(Guid id, CustomerBusinessUpdate request, CancellationToken ct)
        => Run((t, o, u) => repository.SetBusinessAsync(t, o, u, id, request, ct));

    [HttpPost("{id:guid}/erase")] [RequirePermission(Permissions.CustomersErase)]
    public Task<IActionResult> Erase(Guid id, CustomerEraseRequest request, CancellationToken ct)
        => Run((t, o, u) => repository.EraseAsync(t, o, u, id, request, ct));

    /// <summary>The customer list as a CSV download. Every export is logged with who ran it and how many rows it held.</summary>
    [HttpGet("export.csv")] [RequirePermission(Permissions.CustomersExport)]
    public async Task<IActionResult> Export(CancellationToken ct, bool consented = false)
    {
        var result = await Run((t, o, u) => repository.ExportAsync(t, o, u, consented, ct));
        if (result is not OkObjectResult { Value: IReadOnlyList<CustomerExportRow> rows }) return result;
        var name = $"customers-{DateTime.UtcNow.AddHours(5.5):yyyy-MM-dd}{(consented ? "-opted-in" : "")}.csv";
        return File(System.Text.Encoding.UTF8.GetBytes(CustomerCsv.Write(rows)), "text/csv; charset=utf-8", name);
    }

    private async Task<IActionResult> Run<T>(Func<Guid, Guid, Guid, Task<CustomerResult<T>>> work)
    {
        if (tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        Response.Headers.CacheControl = "no-store";
        try
        {
            var result = await work(t, o, u);
            return result.StatusCode == 200 ? Ok(result.Data) : Problem(statusCode: result.StatusCode, detail: result.Error);
        }
        catch (LiveDiningAccessException) { return Forbid(); }
        catch (LiveDiningUnavailableException) { return Problem(statusCode: 503, detail: "The Customers page needs the latest CRM database update (crm_customer_profiles.sql, crm_customer_tags.sql, crm_customer_consent.sql, customer_gstin.sql, then customer_tag_discounts.sql)."); }
    }
}
