using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.DTOs.Tenants;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace HospitalityOS.Api.Controllers;

[ApiController]
[RequireOutlet]
[RequirePermission(Permissions.TenantManage)]
[Route("api/tenants/current/dining")]
public sealed class DiningSetupController : ControllerBase
{
    private readonly IDiningSetupService _dining;
    private readonly ITenantContext _tenantContext;

    public DiningSetupController(IDiningSetupService dining, ITenantContext tenantContext)
    {
        _dining = dining;
        _tenantContext = tenantContext;
    }

    [HttpGet]
    [Authorize(Policy = PolicyNames.RequireTenant)]
    [ProducesResponseType(typeof(DiningFloorDto), StatusCodes.Status200OK)]
    public async Task<IActionResult> Get(CancellationToken cancellationToken)
    {
        var result = await _dining.GetAsync(_tenantContext.TenantId!.Value, cancellationToken);
        return ToAction(result);
    }

    [HttpPost("areas")]
    [Authorize(Policy = PolicyNames.RequireTenant)]
    [RequirePermission(Permissions.TenantManage)]
    public async Task<IActionResult> AddArea([FromBody] SaveDiningAreaRequest request, CancellationToken cancellationToken)
    {
        var result = await _dining.AddAreaAsync(_tenantContext.TenantId!.Value, request.Name, cancellationToken);
        return ToAction(result);
    }

    [HttpPatch("areas/{areaId:guid}")]
    [Authorize(Policy = PolicyNames.RequireTenant)]
    [RequirePermission(Permissions.TenantManage)]
    public async Task<IActionResult> RenameArea(Guid areaId, [FromBody] SaveDiningAreaRequest request, CancellationToken cancellationToken)
    {
        var result = await _dining.RenameAreaAsync(_tenantContext.TenantId!.Value, areaId, request.Name, cancellationToken);
        return ToAction(result);
    }

    [HttpDelete("areas/{areaId:guid}")]
    [Authorize(Policy = PolicyNames.RequireTenant)]
    [RequirePermission(Permissions.TenantManage)]
    public async Task<IActionResult> DeleteArea(Guid areaId, CancellationToken cancellationToken)
    {
        var result = await _dining.DeleteAreaAsync(_tenantContext.TenantId!.Value, areaId, cancellationToken);
        return ToAction(result);
    }

    [HttpPost("tables")]
    [Authorize(Policy = PolicyNames.RequireTenant)]
    [RequirePermission(Permissions.TenantManage)]
    public async Task<IActionResult> AddTable([FromBody] SaveDiningTableRequest request, CancellationToken cancellationToken)
    {
        var result = await _dining.AddTableAsync(
            _tenantContext.TenantId!.Value,
            request.AreaId,
            request.Label,
            request.Seats,
            cancellationToken);
        return ToAction(result);
    }

    [HttpPatch("tables/{tableId:guid}")]
    [Authorize(Policy = PolicyNames.RequireTenant)]
    [RequirePermission(Permissions.TenantManage)]
    public async Task<IActionResult> UpdateTable(Guid tableId, [FromBody] SaveDiningTableRequest request, CancellationToken cancellationToken)
    {
        var result = await _dining.UpdateTableAsync(
            _tenantContext.TenantId!.Value,
            tableId,
            request.AreaId,
            request.Label,
            request.Seats,
            cancellationToken);
        return ToAction(result);
    }

    [HttpDelete("tables/{tableId:guid}")]
    [Authorize(Policy = PolicyNames.RequireTenant)]
    [RequirePermission(Permissions.TenantManage)]
    public async Task<IActionResult> DeleteTable(Guid tableId, CancellationToken cancellationToken)
    {
        var result = await _dining.DeleteTableAsync(_tenantContext.TenantId!.Value, tableId, cancellationToken);
        return ToAction(result);
    }

    [HttpPost("tables/bulk")]
    [Authorize(Policy = PolicyNames.RequireTenant)]
    [RequirePermission(Permissions.TenantManage)]
    public async Task<IActionResult> AddTables([FromBody] BulkDiningTablesRequest request, CancellationToken cancellationToken)
    {
        var result = await _dining.AddTablesAsync(
            _tenantContext.TenantId!.Value,
            request.AreaId,
            request.Start,
            request.End,
            request.Seats,
            cancellationToken);
        return ToAction(result);
    }

    private IActionResult ToAction(DiningCommandResult result)
    {
        if (result.Status == DiningStatus.Ok)
        {
            return Ok(result.Floor);
        }

        var status = result.Status is DiningStatus.NotFound or DiningStatus.TenantMissing
            ? StatusCodes.Status404NotFound
            : result.Status == DiningStatus.Invalid
                ? StatusCodes.Status400BadRequest
                : StatusCodes.Status409Conflict;

        return Problem(detail: result.ErrorMessage, statusCode: status, title: "Table setup");
    }
}

public sealed class SaveDiningAreaRequest
{
    public string Name { get; set; } = string.Empty;
}

public sealed class SaveDiningTableRequest
{
    public Guid AreaId { get; set; }
    public string Label { get; set; } = string.Empty;
    public int Seats { get; set; }
}

public sealed class BulkDiningTablesRequest
{
    public Guid AreaId { get; set; }
    public int Start { get; set; }
    public int End { get; set; }
    public int Seats { get; set; }
}
