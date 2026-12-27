using System.Diagnostics.CodeAnalysis;
using Npgsql;

// Outside any namespace, as some of the tests are.
/// <summary>
/// The connection the app under test uses. With HOS_APP_LOGIN set, that is the limited login the live app has, so a
/// feature that needs more rights fails here first. The tests themselves set up their data as the database's owner.
/// </summary>
internal static class AppLogin
{
    public const string Name = "hospitalityos_app";

    [return: NotNullIfNotNull(nameof(connection))]
    public static string? For(string? connection) =>
        connection is null || Environment.GetEnvironmentVariable("HOS_APP_LOGIN") is not { Length: > 0 } secret ? connection
            : new NpgsqlConnectionStringBuilder(connection) { Username = Name, Password = secret }.ConnectionString;
}
