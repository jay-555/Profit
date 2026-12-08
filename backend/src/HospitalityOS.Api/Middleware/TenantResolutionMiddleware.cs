using HospitalityOS.Application.Abstractions.Authentication;
using HospitalityOS.Application.Abstractions.Tenancy;
using Microsoft.AspNetCore.Mvc;

namespace HospitalityOS.Api.Middleware;

/// <summary>
/// Resolves the active tenant from the X-Tenant-Id header for authenticated requests
/// and verifies that the current user is an active member of that tenant.
/// </summary>
public sealed class TenantResolutionMiddleware
{
    public const string TenantHeaderName = "X-Tenant-Id";

    private readonly RequestDelegate _next;

    public TenantResolutionMiddleware(RequestDelegate next)
    {
        _next = next;
    }

    public async Task InvokeAsync(
        HttpContext context,
        ICurrentUserService currentUser,
        ITenantContext tenantContext,
        ITenantMembershipService membershipService)
    {
        if (currentUser.IsAuthenticated &&
            currentUser.UserId is Guid userId &&
            context.Request.Headers.TryGetValue(TenantHeaderName, out var rawTenantId) &&
            !string.IsNullOrWhiteSpace(rawTenantId))
        {
            if (!Guid.TryParse(rawTenantId.ToString(), out var tenantId))
            {
                await WriteProblemAsync(
                    context,
                    StatusCodes.Status400BadRequest,
                    "Invalid Tenant Header",
                    $"Header '{TenantHeaderName}' must be a valid UUID.");
                return;
            }

            var membership = await membershipService.GetMembershipAsync(
                userId,
                tenantId,
                context.RequestAborted);

            if (membership is null)
            {
                await WriteProblemAsync(
                    context,
                    StatusCodes.Status403Forbidden,
                    "Tenant Access Denied",
                    "You do not have active membership in the requested tenant.");
                return;
            }

            tenantContext.SetTenant(
                membership.TenantId,
                membership.Name,
                membership.Slug,
                membership.Role);
            tenantContext.SetEffectivePermissions(membership.Permissions);
        }

        await _next(context);
    }

    private static Task WriteProblemAsync(
        HttpContext context,
        int statusCode,
        string title,
        string detail)
    {
        context.Response.StatusCode = statusCode;
        return context.Response.WriteAsJsonAsync(new ProblemDetails
        {
            Status = statusCode,
            Title = title,
            Detail = detail
        });
    }
}
