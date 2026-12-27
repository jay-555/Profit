using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

/// <summary>
/// Who the current request is for. The database writes the activity log itself, so a transaction that changes a logged
/// table has to say who is behind it. One that doesn't is logged as a change made directly in the database.
/// </summary>
public static class ActingUser
{
    private static readonly AsyncLocal<Guid?> Current = new();

    /// <summary>Set once per request. It lasts for the calling async method and everything it awaits.</summary>
    public static void Set(Guid? userId) => Current.Value = userId;

    public static async Task<NpgsqlTransaction> BeginNamedTransactionAsync(
        this NpgsqlConnection connection, CancellationToken ct = default)
    {
        var transaction = await connection.BeginTransactionAsync(ct);
        try
        {
            await transaction.NameActorAsync(ct);
            return transaction;
        }
        catch
        {
            await transaction.DisposeAsync();
            throw;
        }
    }

    /// <summary>Local to the transaction, so a pooled connection never carries one person's name into another's request.</summary>
    public static async Task NameActorAsync(this NpgsqlTransaction transaction, CancellationToken ct = default)
    {
        await using var command = new NpgsqlCommand(
            "SELECT set_config('app.actor', @actor, true), set_config('app.source', 'app', true)", transaction.Connection, transaction);
        command.Parameters.AddWithValue("actor", Current.Value?.ToString() ?? "");
        await command.ExecuteNonQueryAsync(ct);
    }
}
