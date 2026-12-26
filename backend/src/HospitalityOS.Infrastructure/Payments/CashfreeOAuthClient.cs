using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using HospitalityOS.Application.Billing;
using HospitalityOS.Infrastructure.Options;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace HospitalityOS.Infrastructure.Payments;

public sealed class CashfreeOAuthClient(
    HttpClient httpClient,
    IOptions<CashfreePartnerOptions> optionsAccessor,
    ILogger<CashfreeOAuthClient> logger) : ICashfreeOAuthClient
{
    private readonly CashfreePartnerOptions _options = optionsAccessor.Value;

    public bool IsConfigured => _options.IsOAuthConfigured;

    public async Task<string> CreateAuthorizationLinkAsync(string merchantId, Guid stateNonce, CancellationToken ct)
    {
        EnsureConfigured();

        var payload = new Dictionary<string, object?>
        {
            ["response_type"] = "code",
            ["scope"] = string.IsNullOrWhiteSpace(_options.OAuthScope) ? "read_write" : _options.OAuthScope.Trim(),
            ["state"] = stateNonce.ToString("N"),
            ["merchant_id"] = merchantId
        };

        using var request = CreateRequest("oauth/auth_link", payload);
        using var response = await SendSafeAsync(request, "create OAuth authorization link", ct);
        await EnsureSuccessAsync(response, "create OAuth authorization link", ct);

        using var doc = await ReadJsonSafeAsync(response, ct);
        var root = UnwrapData(doc.RootElement);
        var url = TryGetString(root, "auth_link")
            ?? TryGetString(root, "authorization_url")
            ?? TryGetString(root, "url")
            ?? TryGetString(root, "link");

        if (string.IsNullOrWhiteSpace(url))
        {
            logger.LogWarning("Cashfree OAuth auth_link response did not include a link.");
            throw new CashfreeOnboardingException(502, "Cashfree did not return an authorization link.");
        }

        return url;
    }

    public async Task<CashfreeOAuthGrant> ExchangeCodeAsync(string code, string? merchantId, CancellationToken ct)
    {
        EnsureConfigured();

        var payload = new Dictionary<string, object?>
        {
            ["grant_type"] = "authorization_code",
            ["code"] = code
        };

        using var request = CreateRequest("oauth/token", payload);
        using var response = await SendSafeAsync(request, "exchange OAuth code", ct);
        await EnsureSuccessAsync(response, "exchange OAuth code", ct);

        using var doc = await ReadJsonSafeAsync(response, ct);
        var root = UnwrapData(doc.RootElement);

        var accessToken = TryGetString(root, "access_token");
        if (string.IsNullOrWhiteSpace(accessToken))
        {
            logger.LogWarning("Cashfree OAuth token response did not include access_token.");
            throw new CashfreeOnboardingException(502, "Cashfree did not return an OAuth access token.");
        }

        var refreshToken = TryGetString(root, "refresh_token");
        var resolvedMerchantId = TryGetString(root, "merchant_id") ?? merchantId?.Trim();
        if (string.IsNullOrWhiteSpace(resolvedMerchantId))
        {
            throw new CashfreeOnboardingException(502, "Cashfree did not return a merchant ID.");
        }

        var expiresInSeconds = root.TryGetProperty("expires_in", out var expProp) && expProp.TryGetInt32(out var secs) && secs > 0
            ? secs
            : 3600;

        return new CashfreeOAuthGrant(
            accessToken,
            refreshToken,
            resolvedMerchantId,
            DateTimeOffset.UtcNow.AddSeconds(expiresInSeconds));
    }

    private void EnsureConfigured()
    {
        if (!_options.IsOAuthConfigured)
        {
            throw new CashfreeOnboardingException(503, "Cashfree OAuth Sandbox is not configured on the backend.");
        }
    }

    private HttpRequestMessage CreateRequest(string relativePath, object body)
    {
        var baseUri = new Uri(CashfreePartnerOptions.SandboxBaseUrl, UriKind.Absolute);
        var request = new HttpRequestMessage(HttpMethod.Post, new Uri(baseUri, relativePath));
        request.Headers.Add("x-partner-apikey", _options.PartnerApiKey.Trim());
        request.Headers.Add("oauth-client-id", _options.OAuthClientId.Trim());
        request.Headers.Add("x-api-version", _options.ApiVersion.Trim());
        request.Content = JsonContent.Create(body);
        return request;
    }

    private async Task<HttpResponseMessage> SendSafeAsync(HttpRequestMessage request, string operation, CancellationToken ct)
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
            logger.LogWarning(ex, "Cashfree OAuth request failed during {Operation}.", operation);
            throw new CashfreeOnboardingException(503, "Unable to reach Cashfree OAuth Sandbox right now. Please try again shortly.");
        }
    }

    private async Task EnsureSuccessAsync(HttpResponseMessage response, string operation, CancellationToken ct)
    {
        if (response.IsSuccessStatusCode)
        {
            return;
        }

        var status = (int)response.StatusCode;
        var (code, message) = await TryReadErrorDetailsAsync(response, ct);
        logger.LogWarning(
            "Cashfree OAuth Sandbox returned HTTP {Status} ({Code}: {Message}) during {Operation}.",
            status,
            code ?? "unknown",
            message ?? "no details",
            operation);

        if (response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
        {
            var detail = string.IsNullOrWhiteSpace(message)
                ? "Cashfree rejected the OAuth credentials or permissions."
                : $"Cashfree rejected the OAuth request: {message}";
            throw new CashfreeOnboardingException(502, detail);
        }

        if (status is >= 400 and < 500)
        {
            var detail = string.IsNullOrWhiteSpace(message)
                ? "Cashfree rejected the OAuth request. Check your OAuth App settings and try again."
                : $"Cashfree rejected the OAuth request: {message}";
            throw new CashfreeOnboardingException(400, detail);
        }

        throw new CashfreeOnboardingException(503, "Cashfree OAuth Sandbox is temporarily unavailable. Please try again shortly.");
    }

    private static async Task<(string? Code, string? Message)> TryReadErrorDetailsAsync(HttpResponseMessage response, CancellationToken ct)
    {
        try
        {
            await using var stream = await response.Content.ReadAsStreamAsync(ct);
            using var doc = await JsonDocument.ParseAsync(stream, cancellationToken: ct);
            var code = TryGetString(doc.RootElement, "code") ?? TryGetString(doc.RootElement, "type");
            var message = TryGetString(doc.RootElement, "message");
            return (code, message);
        }
        catch
        {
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
            throw new CashfreeOnboardingException(502, "Received an invalid response from Cashfree OAuth Sandbox.");
        }
    }

    private static JsonElement UnwrapData(JsonElement root) =>
        root.TryGetProperty("data", out var data) && data.ValueKind == JsonValueKind.Object ? data : root;

    private static string? TryGetString(JsonElement element, string propertyName) =>
        element.TryGetProperty(propertyName, out var prop) && prop.ValueKind == JsonValueKind.String
            ? prop.GetString()
            : null;
}
