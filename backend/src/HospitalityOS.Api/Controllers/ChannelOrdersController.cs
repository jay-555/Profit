using HospitalityOS.Api.Authorization;
using HospitalityOS.Api.Realtime;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Channels;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Hosting;

namespace HospitalityOS.Api.Controllers;

/// <summary>
/// Swiggy and Zomato orders in the Active bills queue. Incoming orders currently arrive through the
/// simulated adapter, in development and tests only. A live aggregator or middleware connection is not configured.
/// </summary>
[ApiController, Authorize(Policy = PolicyNames.RequireTenant), RequireOutlet(AllowAssigned = true)]
[Route("api/tenants/current/channel-orders")]
public sealed class ChannelOrdersController(
    IChannelOrderRepository orders,
    ITenantContext tenant,
    IOutletContext outlet,
    ICurrentUserService user,
    LiveTableNotifier notifier,
    IHostEnvironment environment) : ControllerBase
{
    [HttpGet]
    [RequirePermission(Permissions.OrdersRead)]
    public async Task<IActionResult> List(CancellationToken ct)
    {
        if (Scope() is not { } scope) return Forbid();
        var result = await orders.ListAsync(scope.Tenant, scope.Outlet, scope.Actor, ct);
        if (result.List is not null) { Response.Headers.CacheControl = "no-store"; return Ok(result.List with { SimulatedFeed = result.List.SimulatedFeed && AllowsSampleOrders() }); }
        return Problem(statusCode: result.StatusCode, detail: result.Error);
    }

    [HttpPost("simulate")]
    [RequirePermission(Permissions.OrdersCreate)]
    public async Task<IActionResult> Simulate(SimulateChannelOrderRequest request, CancellationToken ct)
    {
        // A sample order reaches the kitchen once accepted, so a live restaurant must never be able to create one.
        if (!AllowsSampleOrders()) return NotFound();
        if (Scope() is not { } scope) return Forbid();
        var result = await orders.SimulateAsync(scope.Tenant, scope.Outlet, scope.Actor, request.Channel ?? "", request.IncludeUnmapped, ct);
        return await Finish(result, scope.Tenant, scope.Outlet, created: true);
    }

    private bool AllowsSampleOrders() => environment.IsDevelopment() || environment.IsEnvironment("Testing");

    [HttpPost("{id:guid}/map")]
    [RequirePermission(Permissions.OrdersCreate)]
    public async Task<IActionResult> Map(Guid id, MapChannelItemRequest request, CancellationToken ct)
    {
        if (Scope() is not { } scope) return Forbid();
        if (request.ItemId is not Guid item || request.MenuItemId is not Guid menu)
            return Problem(statusCode: 400, detail: "Choose a menu dish for the unmapped item.");
        return await Finish(await orders.MapItemAsync(scope.Tenant, scope.Outlet, scope.Actor, id, item, menu, ct), scope.Tenant, scope.Outlet);
    }

    [HttpPost("{id:guid}/accept")]
    [RequirePermission(Permissions.OrdersCreate)]
    [RequirePermission(Permissions.KotCreate)]
    public async Task<IActionResult> Accept(Guid id, CancellationToken ct)
    {
        if (Scope() is not { } scope) return Forbid();
        return await Finish(await orders.AcceptAsync(scope.Tenant, scope.Outlet, scope.Actor, id, ct), scope.Tenant, scope.Outlet);
    }

    [HttpPost("{id:guid}/reject")]
    [RequirePermission(Permissions.OrdersCreate)]
    public async Task<IActionResult> Reject(Guid id, RejectChannelOrderRequest request, CancellationToken ct)
    {
        if (Scope() is not { } scope) return Forbid();
        return await Finish(await orders.RejectAsync(scope.Tenant, scope.Outlet, scope.Actor, id, request.Reason, ct), scope.Tenant, scope.Outlet);
    }

    [HttpPost("{id:guid}/ready")]
    [RequirePermission(Permissions.OrdersCreate)]
    public async Task<IActionResult> Ready(Guid id, CancellationToken ct)
    {
        if (Scope() is not { } scope) return Forbid();
        return await Finish(await orders.ReadyAsync(scope.Tenant, scope.Outlet, scope.Actor, id, ct), scope.Tenant, scope.Outlet);
    }

    private (Guid Tenant, Guid Outlet, Guid Actor)? Scope() =>
        tenant.TenantId is Guid t && outlet.OutletId is Guid o && user.UserId is Guid u ? (t, o, u) : null;

    private async Task<IActionResult> Finish(ChannelOrderResult result, Guid tenantId, Guid outletId, bool created = false)
    {
        if (result.Order is not null)
        {
            await notifier.AfterCommitAsync(tenantId, outletId);
            Response.Headers.CacheControl = "no-store";
            return created && result.StatusCode == 201 ? StatusCode(201, result.Order) : Ok(result.Order);
        }
        if (result.StatusCode == 409 && result.Code is { } code)
            return Conflict(new ProblemDetails { Status = 409, Title = "Aggregator order unavailable", Detail = result.Error, Extensions = { ["code"] = code } });
        return Problem(statusCode: result.StatusCode, detail: result.Error);
    }
}

public sealed record SimulateChannelOrderRequest(string? Channel, bool IncludeUnmapped = true);
public sealed record MapChannelItemRequest(Guid? ItemId, Guid? MenuItemId);
public sealed record RejectChannelOrderRequest(string? Reason);
