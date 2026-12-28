using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Identity;
using Org.BouncyCastle.Crypto.Generators;
using Org.BouncyCastle.Crypto.Parameters;

namespace HospitalityOS.Api.Authorization;

/// <summary>A stored PIN was mixed with a server secret this server doesn't have, so no PIN can be checked against it.</summary>
public sealed class PinSecretMismatchException()
    :Exception("StaffPins:Secret is missing or differs from the one staff PINs were stored with. Put the original back.");

/// <summary>
/// Turns PINs into something that can be checked but not read back. Each is mixed with a secret kept on the server and
/// then hashed with Argon2id and its own salt. A 4 or 6-digit PIN can be found by trying them all, however slow the hash;
/// it is the secret that makes a copy of the database useless without the server.
/// </summary>
public sealed class PinHasher
{
    // OWASP's minimum for Argon2id. Raising these upgrades each stored PIN at its next sign-in.
    private const int MemoryKib=19456;
    private const int Passes=2;
    private const int Lanes=1;
    private const string Scheme="argon2id";
    /// <summary>In place of the key's name when no secret was set.</summary>
    private const string NoKey="-";
    private const int SecretLength=32;

    private readonly byte[] secret;
    private readonly string key;
    // PINs stored before Argon2id: PBKDF2, checked once more and then replaced.
    private readonly PasswordHasher<string> earlier=new();

    public PinHasher(IConfiguration configuration,ILogger<PinHasher> log)
    {
        var configured=configuration["StaffPins:Secret"]?.Trim();
        if(string.IsNullOrEmpty(configured))
        {
            secret=[];
            key=NoKey;
            log.LogWarning("StaffPins:Secret is not set. Staff PINs are hashed, but a copy of the database would be enough to guess them. See docs/hosting.md.");
            return;
        }
        if(configured.Length<SecretLength)
            throw new InvalidOperationException($"StaffPins:Secret needs at least {SecretLength} characters. Make one with: openssl rand -hex 32");
        secret=Encoding.UTF8.GetBytes(configured);
        // Names the secret without giving it away, so a changed one is noticed instead of every PIN looking wrong.
        key=Convert.ToHexString(HMACSHA256.HashData(secret,"staff-pin-key-name"u8))[..8];
    }

    public string Hash(string pin)
    {
        var salt=RandomNumberGenerator.GetBytes(16);
        return string.Join('$',Scheme,key,$"m={MemoryKib},t={Passes},p={Lanes}",Convert.ToBase64String(salt),
            Convert.ToBase64String(Derive(pin,key,salt,MemoryKib,Passes,Lanes)));
    }

    /// <summary>Whether the PIN is right, and whether to store it again because the stored form is out of date.</summary>
    public (bool Right,bool Outdated) Verify(string stored,string pin)
    {
        if(!stored.StartsWith(Scheme+"$",StringComparison.Ordinal))
            return (earlier.VerifyHashedPassword("",stored,pin)!=PasswordVerificationResult.Failed,true);
        var parts=stored.Split('$');
        var cost=parts[2].Split(',').Select(part=>int.Parse(part.AsSpan(2),CultureInfo.InvariantCulture)).ToArray();
        if(parts[1]!=NoKey && parts[1]!=key)throw new PinSecretMismatchException();
        var right=CryptographicOperations.FixedTimeEquals(Convert.FromBase64String(parts[4]),
            Derive(pin,parts[1],Convert.FromBase64String(parts[3]),cost[0],cost[1],cost[2]));
        return (right,parts[1]!=key || cost is not [MemoryKib,Passes,Lanes]);
    }

    private byte[] Derive(string pin,string keyName,byte[] salt,int memory,int passes,int lanes)
    {
        var input=Encoding.UTF8.GetBytes(pin);
        if(keyName!=NoKey)input=HMACSHA256.HashData(secret,input);
        var argon=new Argon2BytesGenerator();
        argon.Init(new Argon2Parameters.Builder(Argon2Parameters.Argon2id).WithVersion(Argon2Parameters.Version13)
            .WithMemoryAsKB(memory).WithIterations(passes).WithParallelism(lanes).WithSalt(salt).Build());
        var hash=new byte[32];
        argon.GenerateBytes(input,hash);
        return hash;
    }
}
