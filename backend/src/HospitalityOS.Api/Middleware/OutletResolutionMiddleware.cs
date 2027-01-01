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
        IStaffOutletRoleService roles, ICurrentUserService user)
    {
        var requirement = http.GetEndpoint()?.Metadata.GetMetadata<RequireOutletAttribute>();
        if (requirement is null)
        {
            await next(http);
            return;
        }

        if (http.User.Identity?.IsAuthenticated != true)
        {
            await Reject(http, 401, "Session expired or missing", "Your session has expired or you are not signed in. Please sign in again.", "authentication_required");
            return;
        }
        var headerValues = http.Request.Headers[HeaderName].ToArray();
        if (requirement.Optional && (headerValues.Length == 0 || headerValues.All(string.IsNullOrWhiteSpace)))
        {
            await next(http);
            return;
        }
        var isOwner = tenant.MembershipRole == AppRoles.Owner;
        if (!tenant.HasTenant || (!isOwner && (!requirement.AllowAssigned || user.UserId is null)))
        {
            await Reject(http, 403, "Access denied", "You do not have access to this outlet workspace.", "outlet_access_denied");
            return;
        }
        if (!OutletSelection.TryParse(headerValues, out var id))
        {
            await Reject(http, 400, "Invalid outlet", "Select a valid outlet.", "invalid_outlet_header");
            return;
        }

        if (isOwner)
        {
            if (await menu.GetActiveOutletAsync(tenant.TenantId!.Value, id, http.RequestAborted) is null)
            {
                await Reject(http, 403, "Access denied", "You do not have access to this outlet workspace.", "outlet_access_denied");
                return;
            }
        }
        else
        {
            // The scoped grant query joins the active outlet and assignment in the same statement.
            var access = await roles.GetOutletScopedAccessAsync(
                tenant.TenantId!.Value, user.UserId!.Value, id, http.RequestAborted);
            if (access is null)
            {
                await Reject(http, 403, "Access denied", "You do not have access to this outlet workspace.", "outlet_access_denied");
                return;
            }
            tenant.SetEffectivePermissions(requirement.RequireTenantGrant
                ? access.Permissions.Intersect(tenant.EffectivePermissions ?? Array.Empty<string>()).ToArray()
                : access.Permissions);
        }

        outlet.SetOutlet(id);
        await next(http);
    }

    private static async Task Reject(HttpContext http, int status, string title, string detail, string errorCode)
    {
        http.Response.StatusCode = status;
        var problem = new ProblemDetails
        {
            Status = status,
            Title = title,
            Detail = detail,
            Instance = http.Request.Path,
            Extensions = { ["errorCode"] = errorCode }
        };
        var problemService = http.RequestServices.GetService<IProblemDetailsService>();
        if (problemService is not null)
        {
            await problemService.TryWriteAsync(new ProblemDetailsContext
            {
                HttpContext = http,
                ProblemDetails = problem
            });
            return;
        }
        await http.Response.WriteAsJsonAsync(problem, cancellationToken: http.RequestAborted);
    }
}
