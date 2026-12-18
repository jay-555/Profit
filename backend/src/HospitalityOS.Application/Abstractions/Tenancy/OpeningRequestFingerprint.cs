using System.Security.Cryptography;
using System.Text.Json;

namespace HospitalityOS.Application.Abstractions.Tenancy;

public static class OpeningRequestFingerprint
{
    // Versioned canonical encoding. A deployment-wide secret must remain stable
    // for the lifetime of receipts. Never log the key or canonical payload.
    public static byte[] Compute(byte[] key, Guid tenant, Guid outlet, Guid actor, Guid operation,
        Guid table, long version, int guests, DiningCustomerInput customer)
    {
        if (key.Length < 32) throw new ArgumentException("Opening receipt key must contain at least 32 bytes.", nameof(key));
        var normalized = DiningCustomerRules.Normalize(customer)
            ?? throw new ArgumentException("Invalid customer details.", nameof(customer));
        var payload = JsonSerializer.SerializeToUtf8Bytes(new object?[]
        {
            "wtr-opening-v1", tenant, outlet, actor, operation, table, version, guests,
            normalized.Phone, normalized.Name
        });
        try { return HMACSHA256.HashData(key, payload); }
        finally { CryptographicOperations.ZeroMemory(payload); }
    }
}
