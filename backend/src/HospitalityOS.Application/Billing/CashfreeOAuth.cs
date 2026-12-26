namespace HospitalityOS.Application.Billing;

public sealed record CashfreeOAuthGrant(
    string AccessToken,
    string? RefreshToken,
    string MerchantId,
    DateTimeOffset ExpiresAt);

public sealed record CashfreeOAuthStatusView(
    bool Configured,
    string Environment,
    bool Connected,
    string? MerchantId,
    DateTimeOffset? ExpiresAt);

public sealed record CashfreeOAuthConnectionRecord(
    Guid Id,
    Guid TenantId,
    string Environment,
    string MerchantId,
    string EncryptedGrant,
    DateTimeOffset ExpiresAt,
    bool Active);

public interface ICashfreeOAuthClient
{
    bool IsConfigured { get; }
    Task<string> CreateAuthorizationLinkAsync(string merchantId, Guid stateNonce, CancellationToken ct);
    Task<CashfreeOAuthGrant> ExchangeCodeAsync(string code, string? merchantId, CancellationToken ct);
}

public interface ICashfreeOAuthRepository
{
    Task SaveStateNonceAsync(Guid nonce, Guid tenantId, Guid actorId, string mode, CancellationToken ct);
    Task<bool> ConsumeStateNonceAsync(Guid nonce, Guid tenantId, Guid actorId, string mode, CancellationToken ct);
    Task<CashfreeOAuthConnectionRecord?> GetActiveAsync(Guid tenantId, string environment, CancellationToken ct);
    Task UpsertConnectionAsync(
        Guid tenantId,
        string environment,
        string merchantId,
        string encryptedGrant,
        DateTimeOffset expiresAt,
        Guid actorId,
        CancellationToken ct);
    Task<bool> DisconnectAsync(Guid tenantId, string environment, CancellationToken ct);
}

public interface ICashfreeGrantProtector
{
    string Protect(Guid tenantId, string environment, CashfreeOAuthGrant grant);
    CashfreeOAuthGrant Unprotect(Guid tenantId, string environment, string merchantId, string encrypted);
}

public sealed class CashfreeOAuthService(
    ICashfreeOAuthClient client,
    ICashfreeOAuthRepository repository,
    ICashfreeGrantProtector protector,
    ICashfreePartnerClient partner)
{
    public const string SandboxEnvironment = "sandbox";
    public const string OAuthStateMode = "cashfree_sandbox";

    public async Task<CashfreeOAuthStatusView> GetStatusAsync(Guid tenantId, CancellationToken ct)
    {
        var existing = await repository.GetActiveAsync(tenantId, SandboxEnvironment, ct);
        return existing is null
            ? new CashfreeOAuthStatusView(client.IsConfigured, SandboxEnvironment, false, null, null)
            : new CashfreeOAuthStatusView(client.IsConfigured, existing.Environment, existing.ExpiresAt > DateTimeOffset.UtcNow, existing.MerchantId, existing.ExpiresAt);
    }

    // Cashfree echoes this platform reference. Keep it stable across reauthorisation.
    public static string Reference(Guid tenantId) => $"cf_{tenantId:N}"[..28];

    public async Task<(string Url, Guid State)> StartConnectAsync(Guid tenantId, Guid actorId, CancellationToken ct)
    {
        EnsureConfigured();
        var nonce = Guid.NewGuid();
        await repository.SaveStateNonceAsync(nonce, tenantId, actorId, OAuthStateMode, ct);
        var url = await client.CreateAuthorizationLinkAsync(Reference(tenantId), nonce, ct);
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) || uri.Scheme != Uri.UriSchemeHttps ||
            !uri.Host.EndsWith(".cashfree.com", StringComparison.OrdinalIgnoreCase))
            throw new CashfreeOnboardingException(502, "Cashfree returned an invalid authorization address.");
        return (url, nonce);
    }

    public async Task<CashfreeOAuthStatusView> CompleteCallbackAsync(
        Guid tenantId,
        Guid actorId,
        Guid state,
        string code,
        string? merchantId,
        CancellationToken ct)
    {
        EnsureConfigured();
        if (state == Guid.Empty || string.IsNullOrWhiteSpace(code))
        {
            throw new CashfreeOnboardingException(400, "Invalid Cashfree OAuth callback parameters.");
        }

        var validState = await repository.ConsumeStateNonceAsync(state, tenantId, actorId, OAuthStateMode, ct);
        if (!validState)
        {
            throw new CashfreeOnboardingException(400, "Cashfree authorization session expired or is invalid. Please try connecting again.");
        }

        var expected = Reference(tenantId);
        if (!string.IsNullOrEmpty(merchantId) && merchantId != expected)
            throw new CashfreeOnboardingException(409, "This authorization belongs to a different restaurant. Restart OAuth.");
        var grant = await client.ExchangeCodeAsync(code.Trim(), expected, ct);
        if (grant.MerchantId != expected || grant.ExpiresAt <= DateTimeOffset.UtcNow)
            throw new CashfreeOnboardingException(409, "Cashfree could not confirm this restaurant's authorization. Restart OAuth.");
        var status = await partner.GetMerchantStatusAsync(expected, ct);
        status.RequireActive(expected);
        var encrypted = protector.Protect(tenantId, SandboxEnvironment, grant);
        await repository.UpsertConnectionAsync(
            tenantId,
            SandboxEnvironment,
            grant.MerchantId,
            encrypted,
            grant.ExpiresAt,
            actorId,
            ct);

        return new CashfreeOAuthStatusView(true, SandboxEnvironment, true, grant.MerchantId, grant.ExpiresAt);
    }

    public async Task<bool> DisconnectAsync(Guid tenantId, CancellationToken ct)
    {
        EnsureConfigured();
        return await repository.DisconnectAsync(tenantId, SandboxEnvironment, ct);
    }

    private void EnsureConfigured()
    {
        if (!client.IsConfigured)
        {
            throw new CashfreeOnboardingException(
                503,
                "Cashfree OAuth Sandbox is not configured on the backend.");
        }
    }
}
