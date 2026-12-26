namespace HospitalityOS.Application.Billing;

public static class CashfreeOnboardingStatuses
{
    public const string NotStarted = "not_started";
    public const string Creating = "creating";
    public const string PendingKyc = "pending_kyc";
    public const string UnderReview = "under_review";
    public const string Active = "active";
    public const string Rejected = "rejected";
    public const string Unknown = "unknown";
}

public static class CashfreeStatusMapper
{
    /// <summary>
    /// Maps Cashfree partner merchant and PG product statuses to internal onboarding states.
    /// Unknown or unrecognized values always map to <see cref="CashfreeOnboardingStatuses.Unknown"/>, never active.
    /// </summary>
    public static string Map(string? onboardingStatus, string? pgActivationStatus = null)
    {
        var normalized = onboardingStatus?.Trim().ToUpperInvariant();
        var pgNormalized = pgActivationStatus?.Trim().ToUpperInvariant();

        if (normalized == "ACTIVE" && pgNormalized == "ACTIVE")
        {
            return CashfreeOnboardingStatuses.Active;
        }

        return normalized switch
        {
            "CREATED" or "EMAIL_VERIFIED" or "EMAIL VERIFIED" or "MIN_KYC_PENDING" or "PENDING" => CashfreeOnboardingStatuses.PendingKyc,
            "UNDER_REVIEW" or "IN_REVIEW" or "MIN_KYC_APPROVED" or "FULL_KYC_PENDING" => CashfreeOnboardingStatuses.UnderReview,
            "ACTIVE" => CashfreeOnboardingStatuses.UnderReview,
            "REJECTED" or "SUSPENDED" or "BLOCKED" => CashfreeOnboardingStatuses.Rejected,
            _ => CashfreeOnboardingStatuses.Unknown
        };
    }
}

public sealed record CashfreeMerchantRecord(
    Guid Id,
    Guid TenantId,
    string Environment,
    string MerchantId,
    string OnboardingStatus,
    string? RawStatus,
    DateTimeOffset? LastSyncedAt);

public sealed record CashfreeOnboardingView(
    bool Configured,
    string Environment,
    string? MerchantId,
    string Status,
    string? RawStatus,
    DateTimeOffset? LastSyncedAt);

public sealed record CashfreeStartOnboardingResult(
    CashfreeOnboardingView Onboarding,
    string OnboardingLink);

public sealed record CashfreeMerchantCreateCommand(
    string MerchantId,
    string MerchantName,
    string MerchantEmail,
    string? PocPhone,
    string? SiteUrl);

public sealed record CashfreeMerchantStatusResponse(
    string MerchantId,
    string? RawOnboardingStatus,
    string? PgActivationStatus,
    string MappedStatus,
    string? MerchantEmail = null)
{
    public void RequireActive(string requestedId)
    {
        if (MerchantId != requestedId)
            throw new CashfreeOnboardingException(409, "Cashfree returned a different merchant. No account was linked.");
        if (CashfreeStatusMapper.Map(RawOnboardingStatus, PgActivationStatus) != CashfreeOnboardingStatuses.Active)
            throw new CashfreeOnboardingException(409,
                "Merchant and payment gateway (PG) must both be active. Check the merchant in the Cashfree Test dashboard, then retry.");
    }
}

public sealed record LinkCashfreeMerchant(string MerchantId, string? PreviousMerchantId);

public sealed class CashfreeOnboardingException(int statusCode, string message) : Exception(message)
{
    public int StatusCode { get; } = statusCode;
}

public interface ICashfreePartnerClient
{
    bool IsConfigured { get; }
    string Environment { get; }

    Task<CashfreeMerchantStatusResponse> CreateOrGetMerchantAsync(
        CashfreeMerchantCreateCommand command,
        CancellationToken ct);

    Task<string> CreateOnboardingLinkAsync(
        string merchantId,
        CancellationToken ct);

    Task<CashfreeMerchantStatusResponse> GetMerchantStatusAsync(
        string merchantId,
        CancellationToken ct);
}

public interface ICashfreeOnboardingRepository
{
    Task<CashfreeMerchantRecord> LinkAsync(Guid tenantId, Guid actorId, string merchantId,
        string? previousMerchantId, CancellationToken ct);
    Task<CashfreeMerchantRecord?> GetAsync(Guid tenantId, string environment, CancellationToken ct);

    /// <summary>
    /// Atomically acquires a short-lived creation lease for (tenantId, environment), or returns an existing
    /// non-creating record. Returns null if another request currently holds an active creation lease.
    /// </summary>
    Task<CashfreeMerchantRecord?> AcquireCreationLeaseAsync(
        Guid tenantId,
        string environment,
        string deterministicMerchantId,
        Guid actorId,
        CancellationToken ct);

    Task ReleaseCreationLeaseAsync(
        Guid tenantId,
        string environment,
        CancellationToken ct);

    Task<CashfreeMerchantRecord> SaveSyncedStatusAsync(
        Guid tenantId,
        string environment,
        string merchantId,
        string onboardingStatus,
        string? rawStatus,
        CancellationToken ct);
}

public sealed class CashfreeOnboardingService(
    ICashfreePartnerClient client,
    ICashfreeOnboardingRepository repository)
{
    public const string SandboxEnvironment = "sandbox";

    public static string DeterministicMerchantId(Guid tenantId) => $"bd_{tenantId:N}";

    public async Task<CashfreeOnboardingView> GetStatusAsync(Guid tenantId, CancellationToken ct)
    {
        var existing = await repository.GetAsync(tenantId, SandboxEnvironment, ct);
        return ToView(client.IsConfigured, existing);
    }

    public async Task<CashfreeOnboardingView> LinkExistingAsync(Guid tenantId, Guid actorId, string? email,
        LinkCashfreeMerchant input, CancellationToken ct)
    {
        EnsureConfigured();
        var id = input.MerchantId?.Trim();
        if (string.IsNullOrEmpty(id) || id.Length > 100 || !id.All(c => char.IsAsciiLetterOrDigit(c) || c is '_' or '-'))
            throw new CashfreeOnboardingException(400, "Enter the merchant ID from the Cashfree Test dashboard.");
        var remote = await client.GetMerchantStatusAsync(id, ct);
        if (string.IsNullOrWhiteSpace(email) ||
            !string.Equals(email.Trim(), remote.MerchantEmail?.Trim(), StringComparison.OrdinalIgnoreCase))
            throw new CashfreeOnboardingException(403, "The Cashfree merchant email must match your sign-in email. For a different email, use OAuth.");
        remote.RequireActive(id);
        var record = await repository.LinkAsync(tenantId, actorId, id, input.PreviousMerchantId, ct);
        return ToView(true, record);
    }

    public async Task<CashfreeStartOnboardingResult> StartAsync(
        Guid tenantId,
        Guid actorId,
        string tenantName,
        string? actorEmail,
        CancellationToken ct)
    {
        EnsureConfigured();

        var existing = await repository.GetAsync(tenantId, SandboxEnvironment, ct);
        if (existing is not null && existing.OnboardingStatus != CashfreeOnboardingStatuses.Creating)
        {
            var existingLink = await client.CreateOnboardingLinkAsync(existing.MerchantId, ct);
            return new CashfreeStartOnboardingResult(ToView(true, existing), existingLink);
        }

        var merchantId = DeterministicMerchantId(tenantId);
        var leased = await repository.AcquireCreationLeaseAsync(tenantId, SandboxEnvironment, merchantId, actorId, ct);
        if (leased is null)
        {
            throw new CashfreeOnboardingException(
                409,
                "Cashfree onboarding is already starting for this restaurant. Please wait a moment and try again.");
        }

        if (leased.OnboardingStatus != CashfreeOnboardingStatuses.Creating)
        {
            var existingLink = await client.CreateOnboardingLinkAsync(leased.MerchantId, ct);
            return new CashfreeStartOnboardingResult(ToView(true, leased), existingLink);
        }

        var cleanName = string.IsNullOrWhiteSpace(tenantName) ? "BhookDesk Restaurant" : tenantName.Trim();
        var cleanEmail = string.IsNullOrWhiteSpace(actorEmail) ? $"merchant+{tenantId:N}@bhookdesk.local" : actorEmail.Trim();

        CashfreeMerchantRecord saved;
        try
        {
            var created = await client.CreateOrGetMerchantAsync(
                new CashfreeMerchantCreateCommand(merchantId, cleanName, cleanEmail, null, null),
                ct);

            saved = await repository.SaveSyncedStatusAsync(
                tenantId,
                SandboxEnvironment,
                created.MerchantId,
                created.MappedStatus,
                created.RawOnboardingStatus,
                ct);
        }
        catch
        {
            await repository.ReleaseCreationLeaseAsync(tenantId, SandboxEnvironment, CancellationToken.None);
            throw;
        }

        var link = await client.CreateOnboardingLinkAsync(saved.MerchantId, ct);
        return new CashfreeStartOnboardingResult(ToView(true, saved), link);
    }

    public async Task<string> CreateLinkAsync(Guid tenantId, CancellationToken ct)
    {
        EnsureConfigured();

        var existing = await repository.GetAsync(tenantId, SandboxEnvironment, ct);
        if (existing is null || existing.OnboardingStatus == CashfreeOnboardingStatuses.Creating)
        {
            throw new CashfreeOnboardingException(
                409,
                "Start Cashfree onboarding before generating a KYC link.");
        }

        return await client.CreateOnboardingLinkAsync(existing.MerchantId, ct);
    }

    public async Task<CashfreeOnboardingView> RefreshStatusAsync(Guid tenantId, CancellationToken ct)
    {
        EnsureConfigured();

        var existing = await repository.GetAsync(tenantId, SandboxEnvironment, ct);
        if (existing is null)
        {
            throw new CashfreeOnboardingException(
                404,
                "Cashfree onboarding has not been started for this restaurant yet.");
        }

        var remote = await client.GetMerchantStatusAsync(existing.MerchantId, ct);
        var saved = await repository.SaveSyncedStatusAsync(
            tenantId,
            SandboxEnvironment,
            existing.MerchantId,
            remote.MappedStatus,
            remote.RawOnboardingStatus,
            ct);

        return ToView(true, saved);
    }

    private void EnsureConfigured()
    {
        if (!client.IsConfigured)
        {
            throw new CashfreeOnboardingException(
                503,
                "Cashfree Partner Sandbox is not configured on the backend.");
        }
    }

    private static CashfreeOnboardingView ToView(bool configured, CashfreeMerchantRecord? record) =>
        record is null || record.OnboardingStatus == CashfreeOnboardingStatuses.Creating
            ? new CashfreeOnboardingView(configured, SandboxEnvironment, null, CashfreeOnboardingStatuses.NotStarted, null, null)
            : new CashfreeOnboardingView(
                configured,
                record.Environment,
                record.MerchantId,
                record.OnboardingStatus,
                record.RawStatus,
                record.LastSyncedAt);
}
