using System.Text.Json;
using HospitalityOS.Application.Billing;
using Microsoft.AspNetCore.DataProtection;

namespace HospitalityOS.Infrastructure.Payments;

public sealed class CashfreeGrantProtector(IDataProtectionProvider dataProtection) : ICashfreeGrantProtector
{
    private readonly IDataProtector _root = dataProtection.CreateProtector("HospitalityOS.Cashfree.OAuth.v1");

    public string Protect(Guid tenantId, string environment, CashfreeOAuthGrant grant) =>
        _root.CreateProtector($"{tenantId}:{environment}:{grant.MerchantId}")
            .Protect(JsonSerializer.Serialize(grant));

    public CashfreeOAuthGrant Unprotect(Guid tenantId, string environment, string merchantId, string encrypted) =>
        JsonSerializer.Deserialize<CashfreeOAuthGrant>(
            _root.CreateProtector($"{tenantId}:{environment}:{merchantId}").Unprotect(encrypted))
        ?? throw new InvalidOperationException("Unable to deserialize Cashfree OAuth grant.");
}
