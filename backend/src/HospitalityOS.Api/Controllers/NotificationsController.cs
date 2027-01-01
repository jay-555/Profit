using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Notifications;
using HospitalityOS.Application.Abstractions.Tenancy;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace HospitalityOS.Api.Controllers;

/// <summary>A person's alerts at one outlet. Their permissions there decide which kinds they get.</summary>
[ApiController]
[Authorize(Policy = PolicyNames.RequireTenant)]
[RequireOutlet(AllowAssigned = true)]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
[Route("api/tenants/current/notifications")]
public sealed class NotificationsController(INotificationRepository notifications, ITenantContext tenant, IOutletContext outlet,
    ICurrentUserService user) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> Feed(CancellationToken ct)
    {
        if (Scope() is not var (t, o, u)) return Forbid();
        return Ok(await notifications.FeedAsync(t, o, u, tenant.EffectivePermissions ?? [], ct));
    }

    [HttpPost("read")]
    public async Task<IActionResult> Read(ReadNotificationsBody body, CancellationToken ct)
    {
        if (Scope() is not var (t, o, u)) return Forbid();
        if (body.Ids is not { Count: > 0 and <= 100 }) return Problem(statusCode: 400, detail: "Send between 1 and 100 alerts.");
        await notifications.MarkReadAsync(t, o, u, body.Ids, ct);
        return NoContent();
    }

    [HttpPut("settings")]
    public async Task<IActionResult> Save(NotificationSettings settings, CancellationToken ct)
    {
        if (Scope() is not var (t, _, u)) return Forbid();
        return await notifications.SaveSettingsAsync(t, u, settings, ct)
            ? NoContent()
            : Problem(statusCode: 409, detail: "Notifications are not set up in this database yet.");
    }

    private (Guid Tenant, Guid Outlet, Guid User)? Scope() =>
        tenant.TenantId is Guid t && outlet.OutletId is Guid o && user.UserId is Guid u ? (t, o, u) : null;
}

public sealed record ReadNotificationsBody(IReadOnlyList<long>? Ids);
