namespace HospitalityOS.Application.Billing;

/// <summary>Whether a new table, takeaway or delivery order gets one bill for all its KOTs. An order's mode never changes later.</summary>
public static class TableBillPolicy
{
    /// <summary>Every switch such a bill needs, from asking for it to settling it.</summary>
    public static readonly IReadOnlyList<string> Switches =
    [
        "Orders:Enabled", "Kot:Enabled", "Billing:Enabled", "Billing:IssuanceEnabled", "Billing:SessionEstimatesEnabled",
        "Billing:SessionRequestsEnabled", "Billing:SessionCheckoutEnabled", "Billing:PaymentsEnabled", "Billing:SettlementEnabled",
        "Billing:SessionSettlementEnabled"
    ];

    public static string OutletKey(Guid tenant, Guid outlet) => $"Billing:Policies:{tenant:D}:{outlet:D}:TableBillEnabled";

    /// <summary>
    /// The outlet's own setting decides. An outlet without one gets one bill per order as soon as the server can make, take
    /// payment for and settle it, so a table does not fall back to one bill per KOT because a setting was forgotten.
    /// </summary>
    public static bool OneBill(Func<string, string?> setting, Guid tenant, Guid outlet)
    {
        bool On(string key) => string.Equals(setting(key), "true", StringComparison.OrdinalIgnoreCase);
        var own = OutletKey(tenant, outlet);
        return string.IsNullOrWhiteSpace(setting(own)) ? Switches.All(On) : On(own);
    }
}
