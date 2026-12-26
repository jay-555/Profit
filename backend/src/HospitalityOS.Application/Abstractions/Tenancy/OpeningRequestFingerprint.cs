using System.Security.Cryptography;
using System.Text.Json;

namespace HospitalityOS.Application.Abstractions.Tenancy;

public static class OpeningRequestFingerprint
{
    // Versioned canonical encoding. A deployment-wide secret must remain stable
    // for the lifetime of receipts. Never log the key or canonical payload.
    public static byte[] Compute(byte[] key, Guid tenant, Guid outlet, Guid actor, Guid operation,
        Guid table, long version, int guests, DiningCustomerInput customer)
        => ComputeCore(key, "wtr-opening-v1", tenant, outlet, actor, operation, table, version, guests,
            DiningCustomerRules.Normalize(customer) ?? throw new ArgumentException("Invalid customer details.", nameof(customer)));

    public static byte[] ComputeDeskOpening(byte[] key, Guid tenant, Guid outlet, Guid actor, Guid operation,
        Guid table, long version, int guests, DiningCustomerInput? customer)
        => ComputeCore(key, "desk-opening-v1", tenant, outlet, actor, operation, table, version, guests,
            customer is null ? null : DiningCustomerRules.Normalize(customer)
                ?? throw new ArgumentException("Invalid customer details.", nameof(customer)));

    private static byte[] ComputeCore(byte[] key, string format, Guid tenant, Guid outlet, Guid actor, Guid operation,
        Guid table, long version, int guests, DiningCustomerInput? normalized)
    {
        if (key.Length < 32) throw new ArgumentException("Opening receipt key must contain at least 32 bytes.", nameof(key));
        var payload = JsonSerializer.SerializeToUtf8Bytes(new object?[]
        {
            format, tenant, outlet, actor, operation, table, version, guests,
            normalized?.Phone, normalized?.Name
        });
        try { return HMACSHA256.HashData(key, payload); }
        finally { CryptographicOperations.ZeroMemory(payload); }
    }
}
