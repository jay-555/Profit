using System.Globalization;
using System.Text.Json;
using Amazon;
using Amazon.Runtime;
using Amazon.S3;
using Amazon.S3.Model;
using HospitalityOS.Application.Abstractions.Audit;
using HospitalityOS.Infrastructure.Options;
using Microsoft.Extensions.Options;

namespace HospitalityOS.Infrastructure.Persistence;

/// <summary>
/// One small file a day, locked in compliance mode. It holds only ids and fingerprints, nothing about people or sales.
/// </summary>
public sealed class S3SealCopies : ISealCopies, IDisposable
{
    private const string Prefix = "seals/";
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private readonly SealCopyOptions options;
    private readonly AmazonS3Client? client;

    public S3SealCopies(IOptions<SealCopyOptions> settings)
    {
        options = settings.Value;
        if (string.IsNullOrWhiteSpace(options.Bucket)) return;
        var config = new AmazonS3Config { Timeout = TimeSpan.FromSeconds(20), MaxErrorRetry = 2 };
        if (options.ServiceUrl.Length > 0) (config.ServiceURL, config.ForcePathStyle, config.AuthenticationRegion) = (options.ServiceUrl, true, options.Region);
        else config.RegionEndpoint = RegionEndpoint.GetBySystemName(options.Region);
        client = new AmazonS3Client(new BasicAWSCredentials(options.AccessKeyId, options.SecretAccessKey), config);
    }

    public bool IsOn => client is not null;

    public async Task<bool> HasAsync(DateOnly day, CancellationToken ct = default) => (await FirstVersionsAsync(KeyOf(day), ct)).Count > 0;

    public async Task SaveAsync(DateOnly day, IReadOnlyList<SealMark> seals, CancellationToken ct = default) =>
        await client!.PutObjectAsync(new PutObjectRequest
        {
            BucketName = options.Bucket,
            Key = KeyOf(day),
            ContentType = "application/json",
            ContentBody = JsonSerializer.Serialize(seals, Json),
            ObjectLockMode = ObjectLockMode.Compliance,
            ObjectLockRetainUntilDate = DateTime.UtcNow.AddYears(options.KeepYears)
        }, ct);

    public async Task<IReadOnlyDictionary<DateOnly, IReadOnlyList<SealMark>>> ReadAsync(CancellationToken ct = default)
    {
        var days = await FirstVersionsAsync(Prefix, ct);
        var wanted = days.Keys.OrderDescending().Take(30).Union(days.Keys.GroupBy(day => (day.Year, day.Month)).Select(month => month.Min()));
        var read = await Task.WhenAll(wanted.Select(async day =>
        {
            using var saved = await client!.GetObjectAsync(new GetObjectRequest
            {
                BucketName = options.Bucket, Key = KeyOf(day), VersionId = days[day]
            }, ct);
            return (day, seals: await JsonSerializer.DeserializeAsync<SealMark[]>(saved.ResponseStream, Json, ct) ?? []);
        }));
        return read.ToDictionary(copy => copy.day, copy => (IReadOnlyList<SealMark>)copy.seals);
    }

    public void Dispose() => client?.Dispose();

    /// <summary>
    /// Locking keeps a file's first version but still lets someone with the key save another over it, or hide it behind a
    /// delete marker. So the first version is the one that counts.
    /// </summary>
    private async Task<Dictionary<DateOnly, string>> FirstVersionsAsync(string prefix, CancellationToken ct)
    {
        var first = new Dictionary<DateOnly, (DateTime Saved, string Version)>();
        var request = new ListVersionsRequest { BucketName = options.Bucket, Prefix = prefix };
        ListVersionsResponse page;
        do
        {
            page = await client!.ListVersionsAsync(request, ct);
            // Newest first within a key, so on a tie the later one listed is the older.
            foreach (var version in page.Versions ?? [])
            {
                if (version.IsDeleteMarker == true || version.LastModified is not DateTime saved
                    || !DateOnly.TryParseExact(version.Key, KeyFormat, CultureInfo.InvariantCulture, DateTimeStyles.None, out var day)) continue;
                if (!first.TryGetValue(day, out var known) || saved <= known.Saved) first[day] = (saved, version.VersionId);
            }
            (request.KeyMarker, request.VersionIdMarker) = (page.NextKeyMarker, page.NextVersionIdMarker);
        } while (page.IsTruncated == true);
        return first.ToDictionary(day => day.Key, day => day.Value.Version);
    }

    private const string KeyFormat = "'" + Prefix + "'yyyy-MM-dd'.json'";

    private static string KeyOf(DateOnly day) => day.ToString(KeyFormat, CultureInfo.InvariantCulture);
}
