using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using HospitalityOS.Application.Billing;
using HospitalityOS.Infrastructure.Options;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace HospitalityOS.Infrastructure.Payments;

public sealed class CashfreePartnerClient(
    HttpClient httpClient,
    IOptions<CashfreePartnerOptions> optionsAccessor,
    ILogger<CashfreePartnerClient> logger) : ICashfreePartnerClient
{
    private readonly CashfreePartnerOptions _options = optionsAccessor.Value;

    public bool IsConfigured => _options.IsConfigured;
    public string Environment => CashfreePartnerOptions.SandboxEnvironment;

    public async Task<CashfreeMerchantStatusResponse> CreateOrGetMerchantAsync(
        CashfreeMerchantCreateCommand command,
        CancellationToken ct)
    {
        EnsureConfigured();

        var payload = new Dictionary<string, object?>
        {
            ["merchant_id"] = command.MerchantId,
            ["merchant_name"] = command.MerchantName,
            ["merchant_email"] = command.MerchantEmail,
            ["poc_phone"] = string.IsNullOrWhiteSpace(command.PocPhone) ? "9999999999" : command.PocPhone.Trim()
        };
        if (!string.IsNullOrWhiteSpace(command.SiteUrl))
        {
            payload["merchant_site_url"] = command.SiteUrl;
        }

        using var request = CreateRequest(HttpMethod.Post, "merchants", payload);
        using var response = await SendSafeAsync(request, "create merchant", ct);

        if (response.StatusCode == HttpStatusCode.Conflict)
        {
            logger.LogInformation("Cashfree sandbox returned 409 for {MerchantId}; checking existing merchant.", command.MerchantId);
            return await GetExistingAfterConflictAsync(command.MerchantId, ct);
        }

        await EnsureSuccessAsync(response, "create merchant", ct);
        using var doc = await ReadJsonSafeAsync(response, ct);
        return ParseMerchantStatus(command.MerchantId, doc.RootElement);
    }

    public async Task<string> CreateOnboardingLinkAsync(string merchantId, CancellationToken ct)
    {
        EnsureConfigured();

        if (string.IsNullOrWhiteSpace(_options.ReturnUrl))
        {
            throw new CashfreeOnboardingException(
                503,
                "CashfreePartner:ReturnUrl is required to generate an onboarding link.");
        }

        var payload = new Dictionary<string, object?>
        {
            ["type"] = "account_onboarding",
            ["return_url"] = _options.ReturnUrl.Trim()
        };

        var embeddedPath = $"merchants/{Uri.EscapeDataString(merchantId)}/onboarding_link";
        using var request = CreateRequest(HttpMethod.Post, embeddedPath, payload);
        using var response = await SendSafeAsync(request, "generate onboarding link", ct);

        if (response.StatusCode == HttpStatusCode.Forbidden)
        {
            var (code, _) = await TryReadErrorDetailsAsync(response, ct);
            if (string.Equals(code, "feature_not_enabled", StringComparison.OrdinalIgnoreCase))
            {
                logger.LogInformation(
                    "Embedded onboarding link not enabled for {MerchantId}; falling back to standard onboarding link.",
                    merchantId);
                var standardPath = $"merchants/{Uri.EscapeDataString(merchantId)}/onboarding_link/standard";
                using var standardRequest = CreateRequest(HttpMethod.Post, standardPath, payload);
                using var standardResponse = await SendSafeAsync(standardRequest, "generate standard onboarding link", ct);
                return await ReadOnboardingLinkAsync(standardResponse, merchantId, "generate standard onboarding link", ct);
            }
        }

        return await ReadOnboardingLinkAsync(response, merchantId, "generate onboarding link", ct);
    }

    private async Task<string> ReadOnboardingLinkAsync(
        HttpResponseMessage response,
        string merchantId,
        string operation,
        CancellationToken ct)
    {
        await EnsureSuccessAsync(response, operation, ct);

        using var doc = await ReadJsonSafeAsync(response, ct);
        if (doc.RootElement.TryGetProperty("onboarding_link", out var linkProp)
            && linkProp.GetString() is { Length: > 0 } link)
        {
            // Never log the short-lived onboarding link.
            return link;
        }

        logger.LogWarning("Cashfree onboarding link response did not contain onboarding_link for {MerchantId}.", merchantId);
        throw new CashfreeOnboardingException(502, "Cashfree did not return an onboarding link. Please try again.");
    }

    public async Task<CashfreeMerchantStatusResponse> GetMerchantStatusAsync(string merchantId, CancellationToken ct)
    {
        EnsureConfigured();

        var path = $"merchants/{Uri.EscapeDataString(merchantId)}";
        using var request = CreateRequest(HttpMethod.Get, path);
        using var response = await SendSafeAsync(request, "fetch merchant status", ct);
        if (response.StatusCode == HttpStatusCode.NotFound)
            throw new CashfreeOnboardingException(404, "Merchant not found in this Cashfree partner sandbox. Check the merchant ID and environment.");
        await EnsureSuccessAsync(response, "fetch merchant status", ct);

        using var doc = await ReadJsonSafeAsync(response, ct);
        if (!doc.RootElement.TryGetProperty("merchant_id", out var id) || id.ValueKind != JsonValueKind.String ||
            id.GetString() != merchantId)
            throw new CashfreeOnboardingException(502, "Cashfree could not confirm the requested merchant ID.");
        return ParseMerchantStatus(merchantId, doc.RootElement);
    }

    private async Task<CashfreeMerchantStatusResponse> GetExistingAfterConflictAsync(string merchantId, CancellationToken ct)
    {
        var path = $"merchants/{Uri.EscapeDataString(merchantId)}";
        using var request = CreateRequest(HttpMethod.Get, path);
        using var response = await SendSafeAsync(request, "resolve merchant conflict", ct);
        if (response.StatusCode == HttpStatusCode.NotFound)
        {
            throw new CashfreeOnboardingException(
                409,
                "This email is already registered with another Cashfree sandbox merchant.");
        }
        await EnsureSuccessAsync(response, "resolve merchant conflict", ct);

        using var doc = await ReadJsonSafeAsync(response, ct);
        return ParseMerchantStatus(merchantId, doc.RootElement);
    }

    private void EnsureConfigured()
    {
        if (!_options.IsConfigured)
        {
            throw new CashfreeOnboardingException(503, "Cashfree Partner Sandbox is not configured on the backend.");
        }
    }

    private HttpRequestMessage CreateRequest(HttpMethod method, string relativePath, object? body = null)
    {
        var baseUri = new Uri(CashfreePartnerOptions.SandboxBaseUrl, UriKind.Absolute);
        var request = new HttpRequestMessage(method, new Uri(baseUri, relativePath));
        request.Headers.Add("x-partner-apikey", _options.PartnerApiKey.Trim());
        request.Headers.Add("x-api-version", _options.ApiVersion.Trim());
        if (body is not null)
        {
            request.Content = JsonContent.Create(body);
        }
        return request;
    }

    private async Task<HttpResponseMessage> SendSafeAsync(
        HttpRequestMessage request,
        string operation,
        CancellationToken ct)
    {
        try
        {
            return await httpClient.SendAsync(request, ct);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException)
        {
            logger.LogWarning(ex, "Cashfree Partner Sandbox request failed during {Operation}.", operation);
            throw new CashfreeOnboardingException(
                503,
                "Unable to reach Cashfree Partner Sandbox right now. Please try again shortly.");
        }
    }

    private async Task EnsureSuccessAsync(HttpResponseMessage response, string operation, CancellationToken ct)
    {
        if (response.IsSuccessStatusCode)
        {
            return;
        }

        var status = (int)response.StatusCode;
        var (providerCode, providerMessage) = await TryReadErrorDetailsAsync(response, ct);
        logger.LogWarning(
            "Cashfree Partner Sandbox returned HTTP {Status} ({ProviderCode}: {ProviderMessage}) during {Operation}.",
            status,
            providerCode ?? "unknown",
            providerMessage ?? "no details",
            operation);

        if (response.StatusCode == HttpStatusCode.Forbidden && providerCode == "feature_not_enabled" &&
            operation.Contains("onboarding link", StringComparison.Ordinal))
            throw new CashfreeOnboardingException(409,
                "Cashfree has disabled onboarding links for this sandbox. Link an active merchant ID, use OAuth, or ask Cashfree to enable onboarding links.");

        if (response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
        {
            var detail = string.IsNullOrWhiteSpace(providerMessage)
                ? "Cashfree rejected the Partner API key or permissions. Verify your Cashfree Partner Sandbox credentials."
                : $"Cashfree rejected the Partner request: {providerMessage}";
            throw new CashfreeOnboardingException(502, detail);
        }

        if (status is >= 400 and < 500)
        {
            var detail = string.IsNullOrWhiteSpace(providerMessage)
                ? "Cashfree rejected the onboarding request. Verify the restaurant details and try again."
                : $"Cashfree rejected the onboarding request: {providerMessage}";
            throw new CashfreeOnboardingException(400, detail);
        }

        throw new CashfreeOnboardingException(
            503,
            "Cashfree Partner Sandbox is temporarily unavailable. Please try again shortly.");
    }

    private static async Task<(string? Code, string? Message)> TryReadErrorDetailsAsync(HttpResponseMessage response, CancellationToken ct)
    {
        try
        {
            await using var stream = await response.Content.ReadAsStreamAsync(ct);
            using var doc = await JsonDocument.ParseAsync(stream, cancellationToken: ct);
            var code = doc.RootElement.TryGetProperty("code", out var codeProp)
                ? codeProp.GetString()
                : doc.RootElement.TryGetProperty("type", out var typeProp)
                    ? typeProp.GetString()
                    : null;
            var message = doc.RootElement.TryGetProperty("message", out var msgProp)
                ? msgProp.GetString()
                : null;
            return (code, message);
        }
        catch
        {
            // Ignore malformed error body; status code is already logged.
            return (null, null);
        }
    }

    private static async Task<JsonDocument> ReadJsonSafeAsync(HttpResponseMessage response, CancellationToken ct)
    {
        try
        {
            await using var stream = await response.Content.ReadAsStreamAsync(ct);
            return await JsonDocument.ParseAsync(stream, cancellationToken: ct);
        }
        catch (JsonException)
        {
            throw new CashfreeOnboardingException(502, "Received an invalid response from Cashfree Partner Sandbox.");
        }
    }

    internal static CashfreeMerchantStatusResponse ParseMerchantStatus(string fallbackMerchantId, JsonElement root)
    {
        var merchantId = root.TryGetProperty("merchant_id", out var idProp) && idProp.GetString() is { Length: > 0 } id
            ? id
            : fallbackMerchantId;

        var rawOnboardingStatus = root.TryGetProperty("onboarding_status", out var statusProp)
            ? statusProp.GetString()
            : null;

        string? pgActivationStatus = null;
        if (root.TryGetProperty("product_status", out var productsProp) && productsProp.ValueKind == JsonValueKind.Array)
        {
            foreach (var product in productsProp.EnumerateArray())
            {
                if (product.TryGetProperty("product_name", out var nameProp)
                    && string.Equals(nameProp.GetString(), "PG", StringComparison.OrdinalIgnoreCase)
                    && product.TryGetProperty("activation_status", out var actProp))
                {
                    pgActivationStatus = actProp.GetString();
                    break;
                }
            }
        }

        var mappedStatus = CashfreeStatusMapper.Map(rawOnboardingStatus, pgActivationStatus);
        var email = root.TryGetProperty("merchant_email", out var field) && field.ValueKind == JsonValueKind.String
            ? field.GetString() : null;
        return new CashfreeMerchantStatusResponse(merchantId, rawOnboardingStatus, pgActivationStatus, mappedStatus, email);
    }
}
