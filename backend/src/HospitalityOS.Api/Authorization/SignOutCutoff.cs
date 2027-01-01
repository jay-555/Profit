using HospitalityOS.Infrastructure.Persistence;
using Microsoft.Extensions.Caching.Memory;
using Npgsql;

namespace HospitalityOS.Api.Authorization;

/// <summary>
/// "Sign out everywhere" for email accounts. The sign-in service stops renewing sessions; this also refuses the
/// passes it had already issued, which would otherwise work for up to an hour.
/// </summary>
public sealed class SignOutCutoff(IDbConnectionFactory db, IMemoryCache cache)
{
    private static string Key(Guid user) => "signed-out:" + user;

    public void Forget(Guid user) => cache.Remove(Key(user));

    public async Task<bool> IsRevokedAsync(Guid user, long issuedAt, CancellationToken ct)
    {
        // Held briefly so that not every request asks the database.
        var cutoff = await cache.GetOrCreateAsync(Key(user), async entry =>
        {
            entry.AbsoluteExpirationRelativeToNow = TimeSpan.FromSeconds(30);
            try
            {
                await using var c = await db.OpenConnectionAsync(ct);
                await using var cmd = new NpgsqlCommand(
                    "SELECT floor(extract(epoch FROM at))::bigint FROM hospitality_private.user_signout WHERE user_id=@user", c);
                cmd.Parameters.AddWithValue("user", user);
                return await cmd.ExecuteScalarAsync(ct) as long? ?? 0;
            }
            // The update's script has not been run yet, so nobody has signed out everywhere.
            catch (PostgresException error) when (error.SqlState == PostgresErrorCodes.UndefinedTable) { return 0L; }
        });
        return issuedAt < cutoff;
    }
}
