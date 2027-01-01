using HospitalityOS.Infrastructure.Persistence;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
using Npgsql;

namespace HospitalityOS.Api.Authorization;

/// <summary>
/// Marks changes to who can get in. A person who turned on the second sign-in step must have entered their
/// authenticator code in this session; a password alone is not enough. Reading is unaffected.
/// </summary>
[AttributeUsage(AttributeTargets.Class | AttributeTargets.Method)]
public sealed class RequiresSecondStepAttribute : Attribute, IAsyncAuthorizationFilter
{
    public const string ErrorCode = "second_step_required";

    public async Task OnAuthorizationAsync(AuthorizationFilterContext context)
    {
        var http = context.HttpContext;
        var user = http.User;
        // The sign-in service marks every email session "aal1" until the code is entered, then "aal2". PIN
        // sessions carry neither.
        if (HttpMethods.IsGet(http.Request.Method) || user.FindFirst("aal")?.Value != "aal1"
            || !Guid.TryParse(user.FindFirst("sub")?.Value, out var id)) return;
        if (!await IsOnAsync(http.RequestServices.GetRequiredService<IDbConnectionFactory>(), id, http.RequestAborted)) return;
        context.Result = new ObjectResult(new ProblemDetails
        {
            Status = StatusCodes.Status403Forbidden,
            Detail = "Enter the code from your authenticator app, then try again.",
            Extensions = { ["errorCode"] = ErrorCode }
        }) { StatusCode = StatusCodes.Status403Forbidden };
    }

    public static async Task<bool> IsOnAsync(IDbConnectionFactory db, Guid user, CancellationToken ct)
    {
        try
        {
            await using var c = await db.OpenConnectionAsync(ct);
            await using var cmd = new NpgsqlCommand("SELECT 1 FROM hospitality_private.second_step WHERE user_id=@user", c);
            cmd.Parameters.AddWithValue("user", user);
            return await cmd.ExecuteScalarAsync(ct) is not null;
        }
        // The update's script has not been run yet, so nobody has turned it on.
        catch (PostgresException error) when (error.SqlState == PostgresErrorCodes.UndefinedTable) { return false; }
    }
}
