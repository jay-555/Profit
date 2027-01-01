namespace HospitalityOS.Application.Abstractions.Reports;

public sealed record SalesItemRow(string Name, string? VariantName, int Quantity, long TaxableMinor, long TaxMinor, long AmountMinor);
public sealed record SalesCategoryRow(string Name, int Quantity, long AmountMinor);
public sealed record GstRateRow(int RateBps, long TaxableMinor, long CgstMinor, long SgstMinor, long IgstMinor, long TaxMinor);
public sealed record PaymentMethodRow(string Method, int Count, long AmountMinor);
public sealed record CorrectionKindRow(string Kind, int Count, long AmountMinor);
public sealed record WaiterSalesRow(string Name, int Count, long AmountMinor);
/// <summary>What customers with a tag were given, from the tag name kept on each settled bill.</summary>
public sealed record TagDiscountRow(string Name, int Count, long AmountMinor);
/// <summary>Bills given free for one reason, and what the food would have cost before tax. Not part of the discounts.</summary>
public sealed record FreeBillRow(string Reason, int Count, long WorthMinor);
/// <summary>
/// Credit notes made in the period, whenever the bill was. They are not taken off the sales figures, which stay as billed.
/// Gst splits them by rate for the GST return.
/// </summary>
public sealed record SalesReturnSummary(int Count, long TaxableMinor, long TaxMinor, long RoundingMinor, long TotalMinor, IReadOnlyList<GstRateRow> Gst);
public sealed record ChannelSalesRow(string Name, int Count, long AmountMinor);

public sealed record SalesReport(
    DateOnly From,
    DateOnly To,
    Guid OutletId,
    int SettledBillCount,
    long SettledBillTotalMinor,
    long SettledLineTotalMinor,
    long SettledRoundingMinor,
    int IssuedBillCount,
    long IssuedTaxableMinor,
    long IssuedTaxMinor,
    long IssuedRoundingMinor,
    long IssuedTotalMinor,
    long DiscountMinor,
    int DiscountedBillCount,
    IReadOnlyList<SalesItemRow> Items,
    IReadOnlyList<SalesCategoryRow> Categories,
    IReadOnlyList<GstRateRow> Gst,
    long GstCgstMinor,
    long GstSgstMinor,
    long GstIgstMinor,
    IReadOnlyList<PaymentMethodRow> Payments,
    long PaymentTotalMinor,
    long DueCollectedMinor,
    int DueCollectedCount,
    IReadOnlyList<CorrectionKindRow> Corrections,
    bool CorrectionsReady,
    bool DuesReady,
    IReadOnlyList<WaiterSalesRow> Waiters,
    IReadOnlyList<ChannelSalesRow> Channels,
    IReadOnlyList<TagDiscountRow> TagDiscounts,
    int PointsDiscountCount = 0, long PointsDiscountMinor = 0,
    IReadOnlyList<FreeBillRow>? FreeBills = null,
    /// <summary>Null on a database without sales_returns.sql.</summary>
    SalesReturnSummary? Returns = null);

public sealed record SalesReportResult(int StatusCode, SalesReport? Report = null, string? Error = null, string? ErrorCode = null);

public interface ISalesReportsRepository
{
    Task<SalesReportResult> ReadAsync(Guid tenant, Guid outlet, Guid actor, DateOnly from, DateOnly to, CancellationToken ct);
}
