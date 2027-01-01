using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Inventory;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Npgsql;

namespace HospitalityOS.Api.Controllers;

[ApiController, Authorize(Policy = PolicyNames.RequireTenant), RequireOutlet(AllowAssigned = true)]
[Route("api/tenants/current/inventory/supply")]
public sealed class SupplyController(ITenantContext tenant, IOutletContext outlet, ICurrentUserService user,
    ISupplyRepository repository) : ControllerBase
{
    [HttpGet, RequirePermission(Permissions.InventoryRead)]
    public Task<IActionResult> List(CancellationToken ct, bool history = false, int offset = 0) =>
        Run(async scope =>
        {
            if (offset is < 0 or > 100000) return BadRequest();
            return Ok(await repository.List(scope, history, offset, ct));
        });

    [HttpPost, RequirePermission(Permissions.InventoryManage)]
    public Task<IActionResult> Apply(SupplyRequest request, CancellationToken ct) =>
        Run(async scope =>
        {
            if (request.OperationId == Guid.Empty || request.Reference?.Length > 120 ||
                !Valid(request, scope.OutletId)) return BadRequest(new { detail = "Check the supplier, items, quantities and destination." });
            await repository.Apply(scope, request, ct);
            return NoContent();
        });

    private static bool Quantity(decimal value) =>
        value is > 0 and <= 999999999.999m && decimal.Round(value, 3) == value;

    private static bool Valid(SupplyRequest r, Guid source) => r.Action switch
    {
        "order" => r.SupplierId.GetValueOrDefault() != Guid.Empty && r.Lines is { Length: > 0 and <= 100 } lines &&
            lines.All(l => l != null && l.ItemId != Guid.Empty && Quantity(l.Quantity) &&
                l.UnitCost is >= 0 and <= 9999999999.99m && decimal.Round(l.UnitCost, 2) == l.UnitCost) &&
            lines.Select(l => l.ItemId).Distinct().Count() == lines.Length,
        "receive" => r.OrderId.GetValueOrDefault() != Guid.Empty && r.ItemId.GetValueOrDefault() != Guid.Empty && Quantity(r.Quantity),
        "cancel" => r.OrderId.GetValueOrDefault() != Guid.Empty,
        "transfer" => r.DestinationId.GetValueOrDefault() != Guid.Empty && r.DestinationId != source &&
            r.ItemId.GetValueOrDefault() != Guid.Empty && Quantity(r.Quantity),
        _ => false
    };

    private async Task<IActionResult> Run(Func<SupplyScope, Task<IActionResult>> operation)
    {
        if (tenant.TenantId is not Guid t || outlet.OutletId is not Guid o || user.UserId is not Guid u) return Forbid();
        try { return await operation(new(t, o, u)); }
        catch (LiveDiningAccessException) { return Forbid(); }
        catch (SupplyConflict e) { return Problem(statusCode: 409, detail: e.Message); }
        catch (PostgresException e) when (e.SqlState is "42P01" or "42703" or "42883")
        {
            return Problem(statusCode: 503, detail: "Purchasing is not installed in this environment.");
        }
    }
}
