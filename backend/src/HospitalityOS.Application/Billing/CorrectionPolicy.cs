namespace HospitalityOS.Application.Billing;

public static class CorrectionPolicy
{
    public const long MaximumMinor = 100_000_000_000;

    public static string? Validate(string kind, string? reason, long amountMinor, Guid? orderItemId, Guid? paymentId)
    {
        var normalized = reason?.Trim() ?? "";
        if (kind is not ("void" or "comp" or "refund")) return "invalid_kind";
        if (normalized.Length is < 1 or > 500) return "invalid_reason";
        if (amountMinor <= 0 || amountMinor > MaximumMinor) return "invalid_amount";
        if (kind == "refund")
        {
            if (paymentId is null || paymentId == Guid.Empty) return "refund_requires_payment";
            return null;
        }
        if (orderItemId is null || orderItemId == Guid.Empty) return "item_required";
        return null;
    }

    public static bool CanApprove(Guid requestedBy, Guid approverId, bool approverMayDecide) =>
        approverMayDecide && requestedBy != Guid.Empty && approverId != Guid.Empty && requestedBy != approverId;

    public static bool WithinSource(long sourceMinor, long alreadyAdjustedMinor, long requestedMinor) =>
        sourceMinor > 0 && alreadyAdjustedMinor >= 0 && requestedMinor > 0
        && alreadyAdjustedMinor <= sourceMinor
        && requestedMinor <= sourceMinor - alreadyAdjustedMinor;
}
