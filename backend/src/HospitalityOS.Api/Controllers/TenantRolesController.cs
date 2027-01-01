using System.ComponentModel.DataAnnotations;
using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace HospitalityOS.Api.Controllers;

[ApiController]
[Authorize(Policy = PolicyNames.RequireTenant)]
[Route("api/tenants/current/roles")]
[HospitalityOS.Api.Authorization.RequiresSecondStep]
public sealed class TenantRolesController(ITenantContext tenant, ICurrentUserService user, ITenantRoleRepository roles) : ControllerBase
{
    public sealed record CreateRoleRequest(
        [Required] string Key,
        [Required, StringLength(80)] string Label,
        [Required] string[] PermissionKeys);

    public sealed record EditRoleRequest([Required, StringLength(80)] string Label, [Required] string[] PermissionKeys, long Revision);
    public sealed record OverrideRequest(bool? Allowed, DateTimeOffset? ExpiresAt, [StringLength(500)] string? Reason);

    [HttpGet]
    [RequirePermission(Permissions.RolesRead)]
    public async Task<IActionResult> List(CancellationToken ct)
    {
        if (tenant.TenantId is not Guid tenantId)
            return Problem(statusCode: 400, title: "Tenant context missing", detail: "An active tenant context is required.");
        return Ok(new { roles = await roles.ListAsync(tenantId, ct), permissions = Permissions.All });
    }

    [HttpPost]
    [RequirePermission(Permissions.RolesManage)]
    public Task<IActionResult> Create(CreateRoleRequest request, CancellationToken ct) =>
        Save(null, request.Key, request.Label, request.PermissionKeys, null, ct);

    [HttpPut("{id:guid}")]
    [RequirePermission(Permissions.RolesManage)]
    public Task<IActionResult> Edit(Guid id, EditRoleRequest request, CancellationToken ct) =>
        Save(id, "", request.Label, request.PermissionKeys, request.Revision, ct);

    [HttpDelete("{id:guid}")]
    [RequirePermission(Permissions.RolesManage)]
    public Task<IActionResult> Delete(Guid id, CancellationToken ct) =>
        Mutate((tenantId, actor) => roles.DeleteAsync(tenantId, actor, id, ct));

    [HttpGet("staff/{memberId:guid}")]
    [RequirePermission(Permissions.RolesManage)]
    [RequirePermission(Permissions.MembersManage)]
    public async Task<IActionResult> GetMemberAccess(Guid memberId, CancellationToken ct)
    {
        if (tenant.TenantId is not Guid tenantId)
            return Problem(statusCode: 400, title: "Tenant context missing", detail: "An active tenant context is required.");
        try { return Ok(await roles.GetMemberAccessAsync(tenantId, memberId, ct)); }
        catch (RoleMutationException ex) { return Problem(statusCode: ex.Status, detail: ex.Message); }
    }

    [HttpPut("staff/{memberId:guid}/permissions/{permission}")]
    [RequirePermission(Permissions.RolesManage)]
    [RequirePermission(Permissions.MembersManage)]
    public Task<IActionResult> SetOverride(Guid memberId, string permission, OverrideRequest request, CancellationToken ct)
    {
        if (!Permissions.All.Contains(permission))
            return Task.FromResult<IActionResult>(Problem(statusCode: 400, detail: "Unknown permission."));
        return Mutate((tenantId, actor) => roles.SetOverrideAsync(tenantId, actor, memberId,
            permission, request.Allowed, request.ExpiresAt, request.Reason?.Trim(), ct));
    }

    private Task<IActionResult> Save(Guid? id, string key, string label, string[] grants, long? revision, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(label) || grants.Any(grant => !Permissions.All.Contains(grant)))
            return Task.FromResult<IActionResult>(Problem(statusCode: 400, detail: "Enter a label and use known permissions."));
        if (grants.Length == 0)
            return Task.FromResult<IActionResult>(Problem(statusCode: 400, detail: "Choose at least one permission."));
        var normalized = key;
        if (id is null && !RoleKey.TryNormalize(key, out normalized))
            return Task.FromResult<IActionResult>(Problem(statusCode: 400, detail: "Role key must start with a letter and use only lowercase letters, numbers, and underscores."));
        return Mutate((tenantId, actor) => roles.SaveAsync(tenantId, actor, id, normalized, label.Trim(),
            grants.Distinct().Order().ToArray(), revision, ct));
    }

    private async Task<IActionResult> Mutate(Func<Guid, Guid, Task> action)
    {
        if (tenant.TenantId is not Guid tenantId)
            return Problem(statusCode: 400, title: "Tenant context missing", detail: "An active tenant context is required.");
        if (user.UserId is not Guid actor)
            return Unauthorized();
        try
        {
            await action(tenantId, actor);
            return NoContent();
        }
        catch (RoleMutationException ex) { return Problem(statusCode: ex.Status, detail: ex.Message); }
    }
}
