using System.Net.Http.Json;
using System.Text.Json;
using HospitalityOS.Application.Abstractions.Admin;
using HospitalityOS.Infrastructure.Options;
using Microsoft.Extensions.Options;

namespace HospitalityOS.Infrastructure.Authentication;

public sealed class SupabaseAuthAdminClient : ISupabaseAuthAdminClient
{
    private readonly HttpClient _httpClient;
    private readonly SupabaseOptions _options;

    public SupabaseAuthAdminClient(
        HttpClient httpClient,
        IOptions<SupabaseOptions> options)
    {
        _httpClient = httpClient;
        _options = options.Value;
    }

    public async Task<Guid> CreateConfirmedUserAsync(
        string email,
        string password,
        string? fullName = null,
        CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(_options.ServiceRoleKey))
        {
            throw new SupabaseAdminException(
                503,
                "Authentication provisioning is not configured on the server. Contact support.");
        }

        var endpoint = $"{_options.Url.TrimEnd('/')}/auth/v1/admin/users";

        using var request = new HttpRequestMessage(HttpMethod.Post, endpoint)
        {
            Content = JsonContent.Create(new
            {
                email,
                password,
                email_confirm = true,
                user_metadata = string.IsNullOrWhiteSpace(fullName)
                    ? null
                    : new { full_name = fullName.Trim() }
            })
        };

        request.Headers.Add("apikey", _options.ServiceRoleKey);
        if (_options.ServiceRoleKey.StartsWith("eyJ", StringComparison.Ordinal))
        {
            request.Headers.Add("Authorization", $"Bearer {_options.ServiceRoleKey}");
        }

        HttpResponseMessage response;
        try
        {
            response = await _httpClient.SendAsync(request, cancellationToken);
        }
        catch (HttpRequestException)
        {
            throw new SupabaseAdminException(503, "Unable to reach the authentication service. Please try again.");
        }
        catch (TaskCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            throw new SupabaseAdminException(503, "The authentication service timed out. Please try again.");
        }

        using (response)
        {
            var payload = await response.Content.ReadAsStringAsync(cancellationToken);

            if (!response.IsSuccessStatusCode)
            {
                throw MapSupabaseError((int)response.StatusCode, payload);
            }

            using var doc = JsonDocument.Parse(payload);
            if (!doc.RootElement.TryGetProperty("id", out var idElement) ||
                !Guid.TryParse(idElement.GetString(), out var userId))
            {
                throw new SupabaseAdminException(503, "Authentication service returned an invalid user response.");
            }

            return userId;
        }
    }

    private static SupabaseAdminException MapSupabaseError(int statusCode, string payload)
    {
        var upstreamMsg = ExtractMessage(payload);
        var lower = (upstreamMsg + " " + payload).ToLowerInvariant();

        if (lower.Contains("already been registered") || lower.Contains("email_exists") || lower.Contains("already exists"))
        {
            return new SupabaseAdminException(409, "An account with this email address already exists.");
        }

        if (statusCode is 400 or 422)
        {
            return new SupabaseAdminException(
                400,
                string.IsNullOrWhiteSpace(upstreamMsg)
                    ? "Enter a valid email address and strong password."
                    : upstreamMsg);
        }

        if (statusCode is 401 or 403)
        {
            return new SupabaseAdminException(503, "Authentication service credentials are invalid or unauthorized.");
        }

        return new SupabaseAdminException(503, "Authentication provisioning service is currently unavailable. Please try again.");
    }

    private static string? ExtractMessage(string payload)
    {
        if (string.IsNullOrWhiteSpace(payload)) return null;
        try
        {
            using var doc = JsonDocument.Parse(payload);
            foreach (var prop in new[] { "msg", "message", "error_description" })
            {
                if (doc.RootElement.TryGetProperty(prop, out var el) && el.ValueKind == JsonValueKind.String)
                {
                    var text = el.GetString()?.Trim();
                    if (!string.IsNullOrWhiteSpace(text)) return text;
                }
            }
        }
        catch (JsonException)
        {
            // Ignore non-JSON error bodies from upstream auth.
        }

        return null;
    }
}
