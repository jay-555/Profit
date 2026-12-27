namespace HospitalityOS.Infrastructure.Options;

/// <summary>The Amazon S3 bucket that keeps a daily copy of the activity log's seals. Off while Bucket is empty. See docs/hosting.md.</summary>
public sealed class SealCopyOptions
{
    public const string SectionName = "AuditLog:SealCopies";

    public string Bucket { get; set; } = "";
    public string Region { get; set; } = "ap-south-1";
    public string AccessKeyId { get; set; } = "";
    public string SecretAccessKey { get; set; } = "";
    /// <summary>Another S3 service's address. It must support object versions and Object Lock.</summary>
    public string ServiceUrl { get; set; } = "";
    /// <summary>No one, the account's owner included, can delete a copy before this. The Companies Act asks for eight years.</summary>
    public int KeepYears { get; set; } = 8;
}
