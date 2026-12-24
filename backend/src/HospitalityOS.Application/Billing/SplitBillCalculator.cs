namespace HospitalityOS.Application.Billing;

/// <summary>One assigned quantity of a bill line, for split-by-item.</summary>
public sealed record ItemSplitAssignment(Guid OrderItemId, int BillIndex, int Quantity);

/// <summary>One resulting bill after an equal-portion or item split.</summary>
public sealed record SplitPortion(int Index, IReadOnlyList<SessionBillLine> Lines, BillTotals Totals);

/// <summary>
/// Builds separate bills from one table invoice. Equal portions keep every item on every bill
/// and divide the money. Item splits move whole or partial quantities onto two or more bills.
/// Totals of the resulting bills add up to the original total, including round-off.
/// </summary>
public static class SplitBillCalculator
{
    public const int MinParts = 2;
    public const int MaxParts = 12;

    public static long[] EqualShares(long total, int count)
    {
        if (count is < MinParts or > MaxParts || total < count) return [];
        var basis = total / count;
        var remainder = total % count;
        return [.. Enumerable.Range(0, count).Select(i => basis + (i < remainder ? 1 : 0))];
    }

    public static IReadOnlyList<SplitPortion> EqualPortions(IReadOnlyList<SessionBillLine> lines, BillTotals totals, int count)
    {
        ArgumentNullException.ThrowIfNull(lines);
        ArgumentNullException.ThrowIfNull(totals);
        if (lines.Count == 0) throw new ArgumentException("A bill with no lines cannot be split.");
        if (count is < MinParts or > MaxParts) throw new ArgumentOutOfRangeException(nameof(count));

        var portions = new List<SplitPortion>(count);
        var taken = ZeroLines(lines);
        var takenTotals = new BillTotals(0, 0, 0, 0, 0, 0, 0);
        for (var index = 0; index < count; index++)
        {
            var last = index == count - 1;
            var portionLines = new List<SessionBillLine>(lines.Count);
            for (var i = 0; i < lines.Count; i++)
            {
                var source = lines[i];
                var sold = QuantityShare(source.Line.Quantity, count, index);
                var split = last ? Remainder(source.Line, taken[i], sold) : Share(source.Line, count, index, sold, splitShare: true);
                taken[i] = Add(taken[i], split);
                portionLines.Add(source with { Line = split });
            }
            var lineTotal = portionLines.Sum(l => l.Line.TotalMinor);
            var portionTotals = last
                ? Subtract(totals, takenTotals)
                : TotalsFrom(portionLines, rounding: 0, total: lineTotal);
            if (!last) takenTotals = Add(takenTotals, portionTotals);
            portions.Add(new(index + 1, portionLines, portionTotals));
        }
        EnsureBalanced(lines, totals, portions);
        return portions;
    }

    public static IReadOnlyList<SplitPortion> ByItem(IReadOnlyList<SessionBillLine> lines, BillTotals totals,
        int count, IReadOnlyList<ItemSplitAssignment> assignments)
    {
        ArgumentNullException.ThrowIfNull(lines);
        ArgumentNullException.ThrowIfNull(totals);
        ArgumentNullException.ThrowIfNull(assignments);
        if (count is < MinParts or > MaxParts) throw new ArgumentOutOfRangeException(nameof(count));
        if (lines.Count == 0) throw new ArgumentException("A bill with no lines cannot be split.");

        var byItem = lines.ToDictionary(l => l.Line.OrderItemId);
        var assigned = lines.ToDictionary(l => l.Line.OrderItemId, _ => 0);
        var buckets = Enumerable.Range(0, count).ToDictionary(i => i, _ => new List<SessionBillLine>());
        foreach (var assignment in assignments)
        {
            if (!byItem.TryGetValue(assignment.OrderItemId, out var source))
                throw new ArgumentException("Unknown bill line.");
            if (assignment.BillIndex < 0 || assignment.BillIndex >= count)
                throw new ArgumentOutOfRangeException(nameof(assignments));
            if (assignment.Quantity < 1)
                throw new ArgumentException("Each assignment needs a quantity of at least 1.");
            assigned[assignment.OrderItemId] += assignment.Quantity;
            if (assigned[assignment.OrderItemId] > source.Line.Quantity)
                throw new ArgumentException("Assigned quantity is more than the bill line.");
            buckets[assignment.BillIndex].Add(source);
        }
        if (assigned.Any(x => x.Value != byItem[x.Key].Line.Quantity))
            throw new ArgumentException("Every item quantity must be assigned to a bill.");
        if (buckets.Any(b => b.Value.Count == 0))
            throw new ArgumentException("Each split bill needs at least one item.");

        var remainingQty = lines.ToDictionary(l => l.Line.OrderItemId, l => l.Line.Quantity);
        var taken = ZeroLines(lines);
        var portions = new List<SplitPortion>(count);
        var takenTotals = new BillTotals(0, 0, 0, 0, 0, 0, 0);
        for (var index = 0; index < count; index++)
        {
            var last = index == count - 1;
            var portionLines = new List<SessionBillLine>();
            foreach (var source in buckets[index])
            {
                var qty = assignments.Where(a => a.OrderItemId == source.Line.OrderItemId && a.BillIndex == index).Sum(a => a.Quantity);
                remainingQty[source.Line.OrderItemId] -= qty;
                var lastForItem = remainingQty[source.Line.OrderItemId] == 0;
                var split = lastForItem
                    ? Remainder(source.Line, taken[IndexOf(lines, source.Line.OrderItemId)], qty, splitShare: false)
                    : QuantitySlice(source.Line, qty);
                var slot = IndexOf(lines, source.Line.OrderItemId);
                taken[slot] = Add(taken[slot], split);
                portionLines.Add(source with { Line = split });
            }
            BillTotals portionTotals;
            if (last)
                portionTotals = Subtract(totals, takenTotals);
            else
            {
                var lineTotal = portionLines.Sum(l => l.Line.TotalMinor);
                portionTotals = TotalsFrom(portionLines, rounding: 0, total: lineTotal);
                takenTotals = Add(takenTotals, portionTotals);
            }
            portions.Add(new(index + 1, portionLines, portionTotals));
        }
        EnsureBalanced(lines, totals, portions);
        return portions;
    }

    private static int IndexOf(IReadOnlyList<SessionBillLine> lines, Guid itemId)
    {
        for (var i = 0; i < lines.Count; i++) if (lines[i].Line.OrderItemId == itemId) return i;
        throw new ArgumentException("Unknown bill line.");
    }

    private static int QuantityShare(int quantity, int count, int index)
    {
        var basis = quantity / count;
        var remainder = quantity % count;
        return basis + (index < remainder ? 1 : 0);
    }

    private static BillLineSnapshot Share(BillLineSnapshot line, int count, int index, int sold, bool splitShare)
    {
        long Pick(long value) => EqualSharesAllowZero(value, count)[index];
        var tax = line.TaxComponents.Select(c => c with { AmountMinor = Pick(c.AmountMinor) }).ToArray();
        return Repair(line with
        {
            Quantity = line.Quantity,
            GrossMinor = Pick(line.GrossMinor),
            ItemDiscountMinor = Pick(line.ItemDiscountMinor),
            BillDiscountMinor = Pick(line.BillDiscountMinor),
            ServiceMinor = Pick(line.ServiceMinor),
            TaxableMinor = Pick(line.TaxableMinor),
            TaxMinor = tax.Sum(c => c.AmountMinor),
            TotalMinor = Pick(line.TotalMinor),
            TaxComponents = tax,
            SoldQuantity = sold,
            SplitShare = splitShare
        });
    }

    private static BillLineSnapshot QuantitySlice(BillLineSnapshot line, int quantity)
    {
        if (quantity == line.Quantity) return line with { SoldQuantity = quantity, SplitShare = false };
        long Pick(long value) => value * quantity / line.Quantity;
        var tax = line.TaxComponents.Select(c => c with { AmountMinor = Pick(c.AmountMinor) }).ToArray();
        var gross = checked((line.UnitMinor + line.ModifierMinor) * quantity);
        return Repair(line with
        {
            Quantity = quantity,
            GrossMinor = gross,
            ItemDiscountMinor = Pick(line.ItemDiscountMinor),
            BillDiscountMinor = Pick(line.BillDiscountMinor),
            ServiceMinor = Pick(line.ServiceMinor),
            TaxableMinor = Pick(line.TaxableMinor),
            TaxMinor = tax.Sum(c => c.AmountMinor),
            TotalMinor = Pick(line.TotalMinor),
            TaxComponents = tax,
            SoldQuantity = quantity,
            SplitShare = false
        });
    }

    private static BillLineSnapshot Remainder(BillLineSnapshot original, BillLineSnapshot taken, int sold, bool splitShare = true)
    {
        var tax = original.TaxComponents.Select(c =>
        {
            var prior = taken.TaxComponents.FirstOrDefault(x => x.Code == c.Code)?.AmountMinor ?? 0;
            return c with { AmountMinor = c.AmountMinor - prior };
        }).ToArray();
        return Repair(original with
        {
            Quantity = splitShare ? original.Quantity : sold,
            GrossMinor = original.GrossMinor - taken.GrossMinor,
            ItemDiscountMinor = original.ItemDiscountMinor - taken.ItemDiscountMinor,
            BillDiscountMinor = original.BillDiscountMinor - taken.BillDiscountMinor,
            ServiceMinor = original.ServiceMinor - taken.ServiceMinor,
            TaxableMinor = original.TaxableMinor - taken.TaxableMinor,
            TaxMinor = original.TaxMinor - taken.TaxMinor,
            TotalMinor = original.TotalMinor - taken.TotalMinor,
            TaxComponents = tax,
            SoldQuantity = sold,
            SplitShare = splitShare
        });
    }

    private static BillLineSnapshot Repair(BillLineSnapshot line)
    {
        var inclusive = line.Policy.PriceMode == GstPriceMode.Inclusive;
        var taxable = inclusive ? line.TaxableMinor : line.GrossMinor - line.ItemDiscountMinor - line.BillDiscountMinor + line.ServiceMinor;
        var tax = line.TaxComponents.Sum(c => c.AmountMinor);
        var total = taxable + tax;
        if (inclusive)
        {
            total = line.GrossMinor - line.ItemDiscountMinor - line.BillDiscountMinor + line.ServiceMinor;
            taxable = total - tax;
        }
        if (taxable < 0 || tax < 0 || total < 0 || line.GrossMinor < 0)
            throw new InvalidOperationException("Split produced a negative line amount.");
        return line with { TaxableMinor = taxable, TaxMinor = tax, TotalMinor = total };
    }

    private static long[] EqualSharesAllowZero(long total, int count)
    {
        if (total == 0) return new long[count];
        if (total < 0) throw new ArgumentOutOfRangeException(nameof(total));
        var basis = total / count;
        var remainder = total % count;
        return [.. Enumerable.Range(0, count).Select(i => basis + (i < remainder ? 1 : 0))];
    }

    private static BillTotals TotalsFrom(IReadOnlyList<SessionBillLine> lines, long rounding, long total)
    {
        var subtotal = lines.Sum(l => l.Line.GrossMinor);
        var discount = lines.Sum(l => l.Line.ItemDiscountMinor + l.Line.BillDiscountMinor);
        var service = lines.Sum(l => l.Line.ServiceMinor);
        var taxable = lines.Sum(l => l.Line.TaxableMinor);
        var tax = lines.Sum(l => l.Line.TaxMinor);
        if (taxable + tax + rounding != total)
            rounding = total - taxable - tax;
        if (rounding is < -49 or > 50)
            throw new InvalidOperationException("Split round-off is outside the allowed range.");
        return new(subtotal, discount, service, taxable, tax, rounding, total);
    }

    private static void EnsureBalanced(IReadOnlyList<SessionBillLine> original, BillTotals totals, IReadOnlyList<SplitPortion> portions)
    {
        if (portions.Sum(p => p.Totals.TotalMinor) != totals.TotalMinor)
            throw new InvalidOperationException("Split bill totals must add up to the original total.");
        if (portions.Sum(p => p.Totals.TaxMinor) != totals.TaxMinor)
            throw new InvalidOperationException("Split bill tax must add up to the original tax.");
        if (portions.Sum(p => p.Totals.TaxableMinor) != totals.TaxableMinor)
            throw new InvalidOperationException("Split bill taxable amounts must add up to the original taxable amount.");
        if (portions.Sum(p => p.Totals.RoundingMinor) != totals.RoundingMinor)
            throw new InvalidOperationException("Split bill round-off must add up to the original round-off.");
        foreach (var line in original)
        {
            var sold = portions.SelectMany(p => p.Lines).Where(l => l.Line.OrderItemId == line.Line.OrderItemId).Sum(l => l.Line.SoldQuantity ?? l.Line.Quantity);
            if (sold != line.Line.Quantity)
                throw new InvalidOperationException("Split sold quantities must add up to the original quantity.");
        }
        foreach (var portion in portions)
        {
            if (portion.Lines.Count == 0) throw new InvalidOperationException("Each split bill needs lines.");
            if (portion.Totals.TotalMinor != portion.Totals.TaxableMinor + portion.Totals.TaxMinor + portion.Totals.RoundingMinor)
                throw new InvalidOperationException("A split bill total must match taxable, tax and round-off.");
            if (portion.Lines.Sum(l => l.Line.TotalMinor) + portion.Totals.RoundingMinor != portion.Totals.TotalMinor)
                throw new InvalidOperationException("Split bill lines plus round-off must match the bill total.");
        }
    }

    private static BillLineSnapshot[] ZeroLines(IReadOnlyList<SessionBillLine> lines) =>
        [.. lines.Select(l => l.Line with
        {
            GrossMinor = 0, ItemDiscountMinor = 0, BillDiscountMinor = 0, ServiceMinor = 0,
            TaxableMinor = 0, TaxMinor = 0, TotalMinor = 0, SoldQuantity = 0,
            TaxComponents = [.. l.Line.TaxComponents.Select(c => c with { AmountMinor = 0 })]
        })];

    private static BillLineSnapshot Add(BillLineSnapshot a, BillLineSnapshot b) => a with
    {
        GrossMinor = a.GrossMinor + b.GrossMinor,
        ItemDiscountMinor = a.ItemDiscountMinor + b.ItemDiscountMinor,
        BillDiscountMinor = a.BillDiscountMinor + b.BillDiscountMinor,
        ServiceMinor = a.ServiceMinor + b.ServiceMinor,
        TaxableMinor = a.TaxableMinor + b.TaxableMinor,
        TaxMinor = a.TaxMinor + b.TaxMinor,
        TotalMinor = a.TotalMinor + b.TotalMinor,
        SoldQuantity = (a.SoldQuantity ?? 0) + (b.SoldQuantity ?? 0),
        TaxComponents = [.. a.TaxComponents.Select(c => c with { AmountMinor = c.AmountMinor + (b.TaxComponents.FirstOrDefault(x => x.Code == c.Code)?.AmountMinor ?? 0) })]
    };

    private static BillTotals Add(BillTotals a, BillTotals b) => new(
        a.SubtotalMinor + b.SubtotalMinor, a.DiscountMinor + b.DiscountMinor, a.ServiceMinor + b.ServiceMinor,
        a.TaxableMinor + b.TaxableMinor, a.TaxMinor + b.TaxMinor, a.RoundingMinor + b.RoundingMinor, a.TotalMinor + b.TotalMinor);

    private static BillTotals Subtract(BillTotals a, BillTotals b) => new(
        a.SubtotalMinor - b.SubtotalMinor, a.DiscountMinor - b.DiscountMinor, a.ServiceMinor - b.ServiceMinor,
        a.TaxableMinor - b.TaxableMinor, a.TaxMinor - b.TaxMinor, a.RoundingMinor - b.RoundingMinor, a.TotalMinor - b.TotalMinor);
}
