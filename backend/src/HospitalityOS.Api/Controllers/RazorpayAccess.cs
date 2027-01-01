using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;

namespace HospitalityOS.Api.Controllers;

/// <summary>One credential snapshot per request. Never bind gateway identity from browser input.</summary>
public sealed class RazorpayAccess
{
    private readonly string? signingSecret;
    public string? Mode { get; }
    public bool Direct { get; }
    public string AuthType => Direct ? "api_key" : "oauth";
    public string? PublicKey { get; }
    public Guid? TestTenant { get; }
    public string? Fingerprint { get; }

    public RazorpayAccess(IConfiguration config, IHostEnvironment environment)
    {
        var section = config.GetSection("Razorpay");
        var auth = section["AuthType"] ?? "OAuth";
        Direct = auth.Equals("ApiKey", StringComparison.OrdinalIgnoreCase);
        if (section["Enabled"] is not null && !section.GetValue<bool>("Enabled")) return;
        if (Direct)
        {
            var key = section["KeyId"];
            if (!environment.IsDevelopment() || section["Mode"] != "test" || !section.GetValue<bool>("Enabled")
                || !Guid.TryParse(section["TestTenantId"], out var tenant) || tenant == Guid.Empty
                || string.IsNullOrWhiteSpace(section["KeySecret"]) || string.IsNullOrWhiteSpace(key)
                || !key.StartsWith("rzp_test_", StringComparison.Ordinal) || key.Length <= 9
                || key.StartsWith("rzp_test_oauth_", StringComparison.Ordinal)
                || !key[9..].All(char.IsAsciiLetterOrDigit)) return;
            TestTenant = tenant;
            PublicKey = key;
            Fingerprint = "test-key:" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(key)));
            signingSecret = section["KeySecret"];
            Mode = "test";
            return;
        }
        if (!auth.Equals("OAuth",StringComparison.OrdinalIgnoreCase) || section["Mode"] is not ("test" or "live")
            || new[]{"ClientId","ClientSecret","RedirectUri","WebhookSecret"}.Any(k => string.IsNullOrWhiteSpace(section[k]))) return;
        Mode = section["Mode"];
        signingSecret = section["ClientSecret"];
    }

    public bool Allows(Guid tenant) => Mode != null && (!Direct || TestTenant == tenant);

    public AuthenticationHeaderValue Authorization(MerchantGrant grant)
    {
        if (Mode is null) throw new InvalidOperationException("Razorpay is disabled.");
        if (!Direct) return new AuthenticationHeaderValue("Bearer",grant.Access);
        if (grant.Merchant != Fingerprint || grant.Public != PublicKey)
            throw new InvalidOperationException("Test merchant mismatch.");
        var pair = Encoding.UTF8.GetBytes(PublicKey + ":" + signingSecret);
        return new AuthenticationHeaderValue("Basic",Convert.ToBase64String(pair));
    }

    public bool ValidSignature(string order,string payment,string signature) =>
        Mode != null && RazorpayClient.Signed(Encoding.UTF8.GetBytes(order+"|"+payment),signature,signingSecret);
}
