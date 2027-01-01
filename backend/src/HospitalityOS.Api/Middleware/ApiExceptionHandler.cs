using System.Diagnostics;
using System.Text.Json;
using HospitalityOS.Api.Authorization;
using HospitalityOS.Application.Abstractions.Admin;
using HospitalityOS.Application.Abstractions.Tenancy;
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.Mvc;
using Npgsql;

namespace HospitalityOS.Api.Middleware;

/// <summary>
/// Translates unhandled domain, database, and transport exceptions into consistent RFC 7807 ProblemDetails responses
/// with machine-readable error codes and trace correlation, without leaking sensitive internals.
/// </summary>
public sealed class ApiExceptionHandler(
    IProblemDetailsService problemDetailsService,
    ILogger<ApiExceptionHandler> logger) : IExceptionHandler
{
    public async ValueTask<bool> TryHandleAsync(
        HttpContext httpContext,
        Exception exception,
        CancellationToken cancellationToken)
    {
        var traceId = Activity.Current?.Id ?? httpContext.TraceIdentifier;

        if (exception is OperationCanceledException && httpContext.RequestAborted.IsCancellationRequested)
        {
            httpContext.Response.StatusCode = 499;
            return true;
        }

        var (status, title, detail, errorCode, isServerFault) = MapException(exception);

        if (isServerFault)
        {
            logger.LogError(
                exception,
                "Unhandled server failure ({ErrorCode}) on {Method} {Path}. TraceId={TraceId}",
                errorCode,
                httpContext.Request.Method,
                httpContext.Request.Path.Value,
                traceId);
        }
        else
        {
            logger.LogWarning(
                "Handled request exception ({ErrorCode}, HTTP {Status}) on {Method} {Path}: {Message}. TraceId={TraceId}",
                errorCode,
                status,
                httpContext.Request.Method,
                httpContext.Request.Path.Value,
                exception.Message,
                traceId);
        }

        var problem = new ProblemDetails
        {
            Status = status,
            Title = title,
            Detail = detail,
            Instance = httpContext.Request.Path
        };
        problem.Extensions["errorCode"] = errorCode;
        problem.Extensions["traceId"] = traceId;

        httpContext.Response.StatusCode = status;
        return await problemDetailsService.TryWriteAsync(new ProblemDetailsContext
        {
            HttpContext = httpContext,
            Exception = exception,
            ProblemDetails = problem
        });
    }

    public static (int Status, string Title, string Detail, string ErrorCode, bool IsServerFault) MapException(Exception exception) =>
        exception switch
        {
            PinSecretMismatchException =>
                (StatusCodes.Status503ServiceUnavailable,
                 "PIN sign-in is unavailable",
                 "The server's PIN secret is missing or was changed, so PINs can't be checked. Ask whoever looks after the server to put it back.",
                 "pin_secret_mismatch",
                 true),

            PostgresException pg when pg.SqlState == PostgresErrorCodes.UndefinedTable || pg.SqlState == PostgresErrorCodes.UndefinedColumn =>
                (StatusCodes.Status503ServiceUnavailable,
                 "Database schema unavailable",
                 "Required database tables or columns are missing. Ensure pending migrations are applied and retry.",
                 "schema_unavailable",
                 true),

            PostgresException pg when pg.SqlState == PostgresErrorCodes.UniqueViolation =>
                (StatusCodes.Status409Conflict,
                 "Duplicate record",
                 "A record with these unique values already exists.",
                 "duplicate_record",
                 false),

            PostgresException pg when pg.SqlState == PostgresErrorCodes.ForeignKeyViolation =>
                (StatusCodes.Status400BadRequest,
                 "Invalid reference",
                 "The referenced record does not exist or cannot be removed while other records depend on it.",
                 "reference_constraint",
                 false),

            PostgresException pg when pg.SqlState == PostgresErrorCodes.CheckViolation || pg.SqlState == PostgresErrorCodes.InvalidTextRepresentation =>
                (StatusCodes.Status400BadRequest,
                 "Invalid input values",
                 "One or more values violate format or range constraints.",
                 "invalid_value",
                 false),

            PostgresException pg when pg.SqlState == PostgresErrorCodes.SerializationFailure || pg.SqlState == PostgresErrorCodes.DeadlockDetected =>
                (StatusCodes.Status409Conflict,
                 "Concurrent update conflict",
                 "Another change happened at the same time. Please refresh and try again.",
                 "concurrent_conflict",
                 false),

            PostgresException pg when pg.SqlState == "55000" =>
                (StatusCodes.Status409Conflict,
                 "Protected audit record",
                 "This historical ledger record is append-only and cannot be modified or deleted.",
                 "immutable_record",
                 false),

            NpgsqlException or TimeoutException =>
                (StatusCodes.Status503ServiceUnavailable,
                 "Database service unavailable",
                 "Unable to reach the database right now. Please try again shortly.",
                 "database_unavailable",
                 true),

            BadHttpRequestException or JsonException =>
                (StatusCodes.Status400BadRequest,
                 "Malformed request",
                 "The request body or parameters are invalid. Check your input and try again.",
                 "malformed_request",
                 false),

            LiveDiningAccessException =>
                (StatusCodes.Status403Forbidden,
                 "Access denied",
                 "You do not have access to this outlet workspace.",
                 "outlet_access_denied",
                 false),

            LiveDiningUnavailableException =>
                (StatusCodes.Status503ServiceUnavailable,
                 "Live dining unavailable",
                 "Live dining schema or service is currently unavailable.",
                 "live_dining_unavailable",
                 true),

            RoleMutationException roleEx =>
                (roleEx.Status,
                 "Role update rejected",
                 roleEx.Message,
                 "role_mutation_error",
                 false),

            MembershipMutationConflictException conflictEx =>
                (StatusCodes.Status409Conflict,
                 "Membership conflict",
                 conflictEx.Message,
                 "membership_conflict",
                 false),

            SupabaseAdminException authEx =>
                (authEx.StatusCode,
                 "Account provisioning failed",
                 authEx.Message,
                 "auth_provisioning_error",
                 authEx.StatusCode >= 500),

            _ =>
                (StatusCodes.Status500InternalServerError,
                 "Unexpected server error",
                 "Something went wrong on our end. Please try again.",
                 "unexpected_error",
                 true)
        };
}
