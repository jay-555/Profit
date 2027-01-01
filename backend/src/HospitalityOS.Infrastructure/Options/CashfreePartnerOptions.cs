namespace HospitalityOS.Infrastructure.Options;

/// <summary>
/// Backend-only configuration for Cashfree Embedded Payments Partner APIs.
/// Kept strictly separate from PG credentials and restricted to the sandbox environment in this phase.
/// </summary>
public sealed class CashfreePartnerOptions
{
    public const string SectionName = "CashfreePartner";
    public const string SandboxEnvironment = "sandbox";
    public const string SandboxBaseUrl = "https://api-sandbox.cashfree.com/partners/";

    public bool Enabled { get; set; }
    public string Environment { get; set; } = SandboxEnvironment;
    public string PartnerApiKey { get; set; } = string.Empty;
    public string ApiVersion { get; set; } = "2023-01-01";
    public string? ReturnUrl { get; set; }

    public string OAuthClientId { get; set; } = string.Empty;
    public string? OAuthRedirectUri { get; set; }
    public string OAuthScope { get; set; } = "read_write";

    public bool IsSandboxEnvironment =>
        string.Equals(Environment?.Trim(), SandboxEnvironment, StringComparison.OrdinalIgnoreCase);

    public bool IsConfigured =>
        Enabled
        && IsSandboxEnvironment
        && !string.IsNullOrWhiteSpace(PartnerApiKey)
        && !string.IsNullOrWhiteSpace(ApiVersion);

    public bool IsOAuthConfigured =>
        IsConfigured
        && !string.IsNullOrWhiteSpace(OAuthClientId);
}
