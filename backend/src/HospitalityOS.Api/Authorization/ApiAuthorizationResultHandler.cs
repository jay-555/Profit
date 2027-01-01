using HospitalityOS.Api.Authorization;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Authorization.Policy;
using Microsoft.AspNetCore.Mvc;

namespace HospitalityOS.Api.Authorization;

/// <summary>
/// Writes structured RFC 7807 ProblemDetails payloads for 401/403 authorization failures
/// so clients can distinguish expired sessions, missing tenant access, and missing role permissions.
/// </summary>
public sealed class ApiAuthorizationResultHandler : IAuthorizationMiddlewareResultHandler
{
    private readonly AuthorizationMiddlewareResultHandler _fallback = new();

    public async Task HandleAsync(
        RequestDelegate next,
        HttpContext context,
        AuthorizationPolicy policy,
        PolicyAuthorizationResult authorizeResult)
    {
        if (authorizeResult.Succeeded)
        {
            await _fallback.HandleAsync(next, context, policy, authorizeResult);
            return;
        }

        if (authorizeResult.Challenged)
        {
            context.Response.StatusCode = StatusCodes.Status401Unauthorized;
            context.Response.Headers.TryAdd("WWW-Authenticate", "Bearer");
            var problem = new ProblemDetails
            {
                Status = StatusCodes.Status401Unauthorized,
                Title = "Session expired or missing",
                Detail = "Your session has expired or you are not signed in. Please sign in again.",
                Instance = context.Request.Path,
                Extensions = { ["errorCode"] = "authentication_required" }
            };
            await WriteProblemAsync(context, problem);
            return;
        }

        if (authorizeResult.Forbidden)
        {
            var requirements = authorizeResult.AuthorizationFailure?.FailedRequirements.ToArray() ?? [];
            var (errorCode, detail) = requirements switch
            {
                _ when requirements.OfType<TenantMemberRequirement>().Any() =>
                    ("tenant_access_denied", "You do not have active access to this restaurant workspace."),
                _ when requirements.OfType<PlatformAdminRequirement>().Any() =>
                    ("platform_admin_required", "Platform administrator privileges are required for this action."),
                _ =>
                    ("permission_denied", "You do not have permission to perform this action.")
            };

            context.Response.StatusCode = StatusCodes.Status403Forbidden;
            var problem = new ProblemDetails
            {
                Status = StatusCodes.Status403Forbidden,
                Title = "Access denied",
                Detail = detail,
                Instance = context.Request.Path,
                Extensions = { ["errorCode"] = errorCode }
            };
            await WriteProblemAsync(context, problem);
            return;
        }

        await _fallback.HandleAsync(next, context, policy, authorizeResult);
    }

    private static async Task WriteProblemAsync(HttpContext context, ProblemDetails problem)
    {
        var problemService = context.RequestServices.GetService<IProblemDetailsService>();
        if (problemService is not null)
        {
            await problemService.TryWriteAsync(new ProblemDetailsContext
            {
                HttpContext = context,
                ProblemDetails = problem
            });
            return;
        }
        await context.Response.WriteAsJsonAsync(problem, cancellationToken: context.RequestAborted);
    }
}
