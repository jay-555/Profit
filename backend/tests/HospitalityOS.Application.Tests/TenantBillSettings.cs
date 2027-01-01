/// <summary>
/// Tests that issue bills for the shared fixture tenant, or change that tenant's bill settings, run one after another.
/// A bill refuses to issue when the receipt settings changed after its preview, so side by side they fail each other.
/// </summary>
internal static class TenantBillSettings
{
    public const string Collection = "Tenant bill settings";
}
