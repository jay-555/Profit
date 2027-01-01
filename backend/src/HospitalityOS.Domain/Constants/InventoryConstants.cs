namespace HospitalityOS.Domain.Constants;

public static class InventoryUnits
{
    public const string Kilogram = "kg";
    public const string Gram = "g";
    public const string Liter = "l";
    public const string Milliliter = "ml";
    public const string Pieces = "pcs";

    public static readonly IReadOnlySet<string> All = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
    {
        Kilogram, Gram, Liter, Milliliter, Pieces
    };

    public static string? Normalize(string? unit)
    {
        if (string.IsNullOrWhiteSpace(unit)) return null;
        var normalized = unit.Trim().ToLowerInvariant();
        return All.Contains(normalized) ? normalized : null;
    }

    public static bool AreCompatible(string? unitA, string? unitB)
    {
        var a = Normalize(unitA);
        var b = Normalize(unitB);
        if (a is null || b is null) return false;
        return GetFamilyFactor(a).Family == GetFamilyFactor(b).Family;
    }

    public static decimal? ConvertQuantity(decimal quantity, string? fromUnit, string? toUnit)
    {
        var from = Normalize(fromUnit);
        var to = Normalize(toUnit);
        if (from is null || to is null) return null;

        var f = GetFamilyFactor(from);
        var t = GetFamilyFactor(to);
        if (f.Family != t.Family) return null;
        if (from == to) return quantity;

        return quantity * f.ToBaseFactor / t.ToBaseFactor;
    }

    public static decimal ConvertCostPerUnit(decimal avgCostPerBaseUnit, string? baseUnit, string? targetUnit)
    {
        var convertedQtyOfOneTargetInBase = ConvertQuantity(1m, targetUnit, baseUnit);
        if (convertedQtyOfOneTargetInBase is null) return avgCostPerBaseUnit;
        return Math.Round(avgCostPerBaseUnit * convertedQtyOfOneTargetInBase.Value, 4, MidpointRounding.AwayFromZero);
    }

    private static (string Family, decimal ToBaseFactor) GetFamilyFactor(string unit) => unit switch
    {
        Kilogram => ("mass", 1000m),
        Gram => ("mass", 1m),
        Liter => ("volume", 1000m),
        Milliliter => ("volume", 1m),
        _ => ("count", 1m)
    };
}

public static class InventoryMovementTypes
{
    public const string GrnReceipt = "grn_receipt";
    public const string Restock = "restock";
    public const string Wastage = "wastage";
    public const string Spoilage = "spoilage";
    public const string Adjustment = "adjustment";
    public const string StockTake = "stock_take";
    public const string OrderConsumption = "order_consumption";
    public const string TransferIn = "transfer_in";
    public const string TransferOut = "transfer_out";

    public static readonly IReadOnlySet<string> Inbound = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
    {
        GrnReceipt, Restock, TransferIn
    };

    public static readonly IReadOnlySet<string> Outbound = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
    {
        Wastage, Spoilage, OrderConsumption, TransferOut
    };

    public static readonly IReadOnlySet<string> AdjustTypes = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
    {
        Wastage, Spoilage, Adjustment, StockTake
    };

    public static string? NormalizeAdjustment(string? movementType)
    {
        if (string.IsNullOrWhiteSpace(movementType)) return null;
        var normalized = movementType.Trim().ToLowerInvariant().Replace('-', '_');
        return AdjustTypes.Contains(normalized) ? normalized : null;
    }
}

public static class InventoryStockLevels
{
    public const string Healthy = "healthy";
    public const string Low = "low";
    public const string Critical = "critical";

    public static string Compute(decimal onHand, decimal parLevel, decimal reorderPoint)
    {
        if (onHand <= 0 || (reorderPoint > 0 && onHand <= reorderPoint))
        {
            return Critical;
        }

        if (parLevel > 0 && onHand < parLevel)
        {
            return Low;
        }

        return Healthy;
    }
}
