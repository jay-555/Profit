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
            throw new InvalidOperationException(
                "Supabase:ServiceRoleKey must be configured in dotnet user-secrets to create new owner accounts.");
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

        using var response = await _httpClient.SendAsync(request, cancellationToken);
        var payload = await response.Content.ReadAsStringAsync(cancellationToken);

        if (!response.IsSuccessStatusCode)
        {
            throw new InvalidOperationException(
                $"Failed to create Supabase user ({(int)response.StatusCode}): {payload}");
        }

        using var doc = JsonDocument.Parse(payload);
        if (!doc.RootElement.TryGetProperty("id", out var idElement) ||
            !Guid.TryParse(idElement.GetString(), out var userId))
        {
            throw new InvalidOperationException("Supabase Admin API did not return a valid user id.");
        }

        return userId;
    }
}
