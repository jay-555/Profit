namespace HospitalityOS.Infrastructure.Options;

/// <summary>
/// Configuration settings for Supabase JWT authentication and Admin API.
/// </summary>
public sealed class SupabaseOptions
{
    public const string SectionName = "Supabase";

    public string Url { get; set; } = string.Empty;
    public string Audience { get; set; } = "authenticated";
    public string? JwtSecret { get; set; }

    /// <summary>
    /// Secret / service_role key for server-side Admin API calls (e.g. creating users).
    /// Store in dotnet user-secrets or environment variables, never in source control.
    /// </summary>
    public string? ServiceRoleKey { get; set; }
}
