using HospitalityOS.Application.Abstractions.Reports;

namespace HospitalityOS.Application.Reports;

/// <summary>
/// Assembles owner sales reports from ledger slices and checks that the slices still add up.
/// Item, category, discount and payment totals come from settled (paid) bills.
/// GST comes from every issued bill, including unpaid and part-paid ones.
/// </summary>
public static class SalesReportCalculator
{
    public const int MaxRangeDays = 366;

    public static string? ValidateRange(DateOnly from, DateOnly to)
    {
        if (to < from) return "The end date cannot be before the start date.";
        if (to.DayNumber - from.DayNumber + 1 > MaxRangeDays) return "Choose a date range of 366 days or fewer.";
        return null;
    }

    public static SalesReport Assemble(
        DateOnly from,
        DateOnly to,
        Guid outletId,
        int settledBillCount,
        long settledBillTotalMinor,
        long settledRoundingMinor,
        int issuedBillCount,
        long issuedTaxableMinor,
        long issuedTaxMinor,
        long issuedRoundingMinor,
        long issuedTotalMinor,
        long discountMinor,
        int discountedBillCount,
        IReadOnlyList<SalesItemRow> items,
        IReadOnlyList<SalesCategoryRow> categories,
        IReadOnlyList<GstRateRow> gst,
        IReadOnlyList<PaymentMethodRow> payments,
        long dueCollectedMinor,
        int dueCollectedCount,
        IReadOnlyList<CorrectionKindRow> corrections,
        bool correctionsReady,
        bool duesReady,
        IReadOnlyList<WaiterSalesRow>? waiters = null,
        IReadOnlyList<ChannelSalesRow>? channels = null,
        IReadOnlyList<TagDiscountRow>? tagDiscounts = null,
        int pointsDiscountCount = 0, long pointsDiscountMinor = 0,
        IReadOnlyList<FreeBillRow>? freeBills = null,
        SalesReturnSummary? returns = null)
    {
        waiters ??= [];
        channels ??= [];
        if (settledBillCount < 0 || issuedBillCount < 0 || discountedBillCount < 0 || dueCollectedCount < 0)
            throw new ArgumentOutOfRangeException(nameof(settledBillCount));
        if (dueCollectedMinor < 0) throw new ArgumentOutOfRangeException(nameof(dueCollectedMinor));

        var itemRows = items.OrderByDescending(i => i.AmountMinor).ThenBy(i => i.Name, StringComparer.Ordinal).ThenBy(i => i.VariantName, StringComparer.Ordinal).ToArray();
        var categoryRows = categories.OrderByDescending(c => c.AmountMinor).ThenBy(c => c.Name, StringComparer.Ordinal).ToArray();
        var gstRows = gst.OrderBy(g => g.RateBps).ToArray();
        var paymentRows = payments.OrderBy(p => p.Method, StringComparer.Ordinal).ToArray();
        var correctionRows = corrections.OrderBy(c => c.Kind, StringComparer.Ordinal).ToArray();
        var waiterRows = waiters.OrderByDescending(w => w.AmountMinor).ThenBy(w => w.Name, StringComparer.Ordinal).ToArray();
        var channelRows = channels.OrderByDescending(c => c.AmountMinor).ThenBy(c => c.Name, StringComparer.Ordinal).ToArray();

        foreach (var item in itemRows)
        {
            if (item.Quantity < 0 || item.TaxableMinor < 0 || item.TaxMinor < 0 || item.AmountMinor < 0)
                throw new ArgumentOutOfRangeException(nameof(items));
        }
        foreach (var category in categoryRows)
        {
            if (category.Quantity < 0 || category.AmountMinor < 0) throw new ArgumentOutOfRangeException(nameof(categories));
        }
        foreach (var rate in gstRows)
        {
            if (rate.RateBps < 0 || rate.TaxableMinor < 0 || rate.CgstMinor < 0 || rate.SgstMinor < 0 || rate.IgstMinor < 0 || rate.TaxMinor < 0)
                throw new ArgumentOutOfRangeException(nameof(gst));
            if (rate.CgstMinor + rate.SgstMinor + rate.IgstMinor != rate.TaxMinor)
                throw new InvalidOperationException("GST components on a rate row must add up to that row's tax.");
        }
        foreach (var payment in paymentRows)
        {
            if (payment.Count < 1 || payment.AmountMinor < 0) throw new ArgumentOutOfRangeException(nameof(payments));
        }
        foreach (var correction in correctionRows)
        {
            if (correction.Count < 1 || correction.AmountMinor < 0) throw new ArgumentOutOfRangeException(nameof(corrections));
        }
        foreach (var waiter in waiterRows)
        {
            if (waiter.Count < 1 || waiter.AmountMinor < 0 || string.IsNullOrWhiteSpace(waiter.Name))
                throw new ArgumentOutOfRangeException(nameof(waiters));
        }
        foreach (var channel in channelRows)
        {
            if (channel.Count < 1 || channel.AmountMinor < 0 || string.IsNullOrWhiteSpace(channel.Name))
                throw new ArgumentOutOfRangeException(nameof(channels));
        }

        var settledLineTotal = itemRows.Sum(i => i.AmountMinor);
        var categoryTotal = categoryRows.Sum(c => c.AmountMinor);
        var gstTax = gstRows.Sum(g => g.TaxMinor);
        var gstTaxable = gstRows.Sum(g => g.TaxableMinor);
        var paymentTotal = paymentRows.Sum(p => p.AmountMinor);

        if (categoryTotal != settledLineTotal)
            throw new InvalidOperationException("Category totals must match item totals on settled bill lines.");
        if (settledLineTotal + settledRoundingMinor != settledBillTotalMinor)
            throw new InvalidOperationException("Settled bill lines plus round-off must match settled bill totals.");
        if (gstTax != issuedTaxMinor)
            throw new InvalidOperationException("GST summary tax must match tax on issued bills.");
        if (gstTaxable != issuedTaxableMinor)
            throw new InvalidOperationException("GST summary taxable amount must match issued bills.");
        if (issuedTaxableMinor + issuedTaxMinor + issuedRoundingMinor != issuedTotalMinor)
            throw new InvalidOperationException("Issued bill taxable amount, tax and round-off must match issued totals.");
        if (paymentTotal != settledBillTotalMinor)
            throw new InvalidOperationException("Payment method totals must match settled bill totals.");
        if (waiterRows.Sum(w => w.AmountMinor) != settledBillTotalMinor && waiterRows.Length > 0)
            throw new InvalidOperationException("Waiter sales must match settled bill totals.");
        if (waiterRows.Length == 0 && settledBillCount > 0)
            throw new InvalidOperationException("Waiter sales must match settled bill totals.");
        if (channelRows.Sum(c => c.AmountMinor) != settledBillTotalMinor && channelRows.Length > 0)
            throw new InvalidOperationException("Channel sales must match settled bill totals.");
        if (channelRows.Length == 0 && settledBillCount > 0)
            throw new InvalidOperationException("Channel sales must match settled bill totals.");

        var tagRows = (tagDiscounts ?? []).OrderByDescending(t => t.AmountMinor).ThenBy(t => t.Name, StringComparer.Ordinal).ToArray();
        if (tagRows.Sum(t => t.AmountMinor) + pointsDiscountMinor > discountMinor)
            throw new InvalidOperationException("Tag and points discounts cannot be more than all discounts.");

        var freeRows = (freeBills ?? []).OrderByDescending(f => f.WorthMinor).ThenBy(f => f.Reason, StringComparer.Ordinal).ToArray();
        if (freeRows.Any(f => f.Count < 1 || f.WorthMinor < 0)) throw new ArgumentOutOfRangeException(nameof(freeBills));
        if (freeRows.Sum(f => f.Count) > settledBillCount) throw new InvalidOperationException("Free bills cannot be more than all settled bills.");

        if (returns is not null && (returns.TaxableMinor + returns.TaxMinor + returns.RoundingMinor != returns.TotalMinor
            || returns.Gst.Sum(g => g.TaxableMinor) != returns.TaxableMinor || returns.Gst.Sum(g => g.TaxMinor) != returns.TaxMinor))
            throw new InvalidOperationException("Sales returns must match their credit notes.");

        return new(
            from, to, outletId,
            settledBillCount, settledBillTotalMinor, settledLineTotal, settledRoundingMinor,
            issuedBillCount, issuedTaxableMinor, issuedTaxMinor, issuedRoundingMinor, issuedTotalMinor,
            discountMinor, discountedBillCount,
            itemRows, categoryRows, gstRows,
            gstRows.Sum(g => g.CgstMinor), gstRows.Sum(g => g.SgstMinor), gstRows.Sum(g => g.IgstMinor),
            paymentRows, paymentTotal, dueCollectedMinor, dueCollectedCount,
            correctionRows, correctionsReady, duesReady, waiterRows, channelRows, tagRows, pointsDiscountCount, pointsDiscountMinor, freeRows, returns);
    }
}
