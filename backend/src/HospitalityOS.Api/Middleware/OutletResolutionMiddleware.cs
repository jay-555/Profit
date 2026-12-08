using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Menu;
using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Services;
using HospitalityOS.Domain.Constants;
using Microsoft.AspNetCore.Mvc;

namespace HospitalityOS.Api.Middleware;

public sealed class OutletResolutionMiddleware(RequestDelegate next)
{
    public const string HeaderName = "X-Outlet-Id";

    public async Task InvokeAsync(HttpContext http, ITenantContext tenant, IOutletContext outlet, IMenuService menu,
        IStaffOutletAssignments assignments, ICurrentUserService user)
    {
        var requirement = http.GetEndpoint()?.Metadata.GetMetadata<RequireOutletAttribute>();
        if (requirement is null)
        {
            await next(http);
            return;
        }

        if (http.User.Identity?.IsAuthenticated != true)
        {
            await Reject(http, 401, "Authentication required.");
            return;
        }
        var isOwner = tenant.MembershipRole == AppRoles.Owner;
        if (!tenant.HasTenant || (!isOwner && (!requirement.AllowAssigned || user.UserId is null)))
        {
            await Reject(http, 403, "Outlet access denied.");
            return;
        }
        if (!OutletSelection.TryParse(http.Request.Headers[HeaderName].ToArray(), out var id))
        {
            await Reject(http, 400, "Select a valid outlet.");
            return;
        }

        var available = OutletSelection.Accessible(tenant.TenantId!.Value,
            await menu.GetOutletsAsync(tenant.TenantId.Value, http.RequestAborted));
        if (!available.Any(o => o.Id == id) ||
            (!isOwner && !(await assignments.AccessibleIdsAsync(tenant.TenantId.Value, user.UserId!.Value, http.RequestAborted)).Contains(id)))
        {
            await Reject(http, 403, "Outlet access denied.");
            return;
        }

        outlet.SetOutlet(id);
        await next(http);
    }

    private static Task Reject(HttpContext http, int status, string detail)
    {
        http.Response.StatusCode = status;
        return http.Response.WriteAsJsonAsync(new ProblemDetails { Status = status, Detail = detail },
            cancellationToken: http.RequestAborted);
    }
}
