using System.Security.Cryptography;

namespace HospitalityOS.Application.Abstractions.Tenancy;

public static class OpeningReceiptReplay
{
    public static LiveTableResult Resolve(Guid operation, Guid requestedTable, long requestedVersion,
        byte[] requestedFingerprint, Guid storedTable, Guid storedSession, long storedVersion, byte[] storedFingerprint)
    {
        // Compare fixed-size digests, not raw customer data or string encodings.
        var matches = requestedFingerprint.Length == 32 && storedFingerprint.Length == 32 &&
            CryptographicOperations.FixedTimeEquals(requestedFingerprint, storedFingerprint);
        if (!matches || requestedTable != storedTable || requestedVersion != storedVersion ||
            storedVersion < 0 || storedVersion == long.MaxValue || storedSession == Guid.Empty || operation == Guid.Empty)
            return new(409, "Operation ID has already been used with different opening details.");
        return new(200, Receipt: new(operation, storedTable, storedSession, storedVersion + 1), Replayed: true);
    }
}
