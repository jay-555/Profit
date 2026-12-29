namespace HospitalityOS.Application.Billing;

/// <summary>
/// Due is the part of a bill left owing by the table's customer. Other is anything else staff name in a note, such as a voucher.
/// New methods go last, so the numbers the screens read keep their meaning.
/// </summary>
public enum PaymentMethod { Cash, Upi, DebitCard, CreditCard, Due, BankTransfer, Card, NetBanking, Wallet, OtherGateway, Other }
public sealed record PaymentPreferences(bool Cash, bool Upi, bool DebitCard, bool CreditCard, bool Due = false, bool Verified = false, bool Other = false);
public sealed record PaymentAmounts(long AmountMinor, long? CashTenderedMinor, long ChangeMinor, long RemainingMinor);

public static class PaymentCalculator
{
    public static bool ValidLedger(long total, string status, long version, IReadOnlyList<RecordedPayment> payments)
    {
        if (total < 0 || total > BillingCalculator.MaximumMinor) return false;
        // A free bill is paid without a payment: marking it so is its only version step.
        if (total == 0 && status == "paid" && version == 1) return payments.Count == 0;
        if (version != payments.Count) return false;
        var balance = total;
        for (var i = 0; i < payments.Count; i++)
        {
            var p = payments[i];
            if (p.ResultingBillVersion != i + 1 || p.AmountMinor <= 0 || p.AmountMinor > balance) return false;
            balance -= p.AmountMinor;
            if (p.RemainingMinor != balance) return false;
        }
        return status switch
        {
            "issued" => payments.Count == 0,
            "partially_paid" => payments.Count > 0 && balance > 0,
            "paid" => balance == 0,
            _ => false
        };
    }

    public static PaymentAmounts CalculateSession(long totalMinor, long paidMinor, PaymentMethod method,
        long amountMinor, long? cashTenderedMinor, PaymentPreferences preferences, long tipMinor = 0)
    {
        if (totalMinor <= 0 || totalMinor > BillingCalculator.MaximumMinor || paidMinor < 0 ||
            paidMinor >= totalMinor || amountMinor <= 0 || amountMinor > totalMinor - paidMinor)
            throw new ArgumentException("Payment must be positive and within the outstanding balance.");
        var tender = Calculate(amountMinor, 0, method, amountMinor, cashTenderedMinor, preferences, tipMinor);
        return tender with { RemainingMinor = totalMinor - paidMinor - amountMinor };
    }

    private static bool TakesTip(PaymentMethod method) => method is PaymentMethod.Cash or PaymentMethod.Upi
        or PaymentMethod.DebitCard or PaymentMethod.CreditCard or PaymentMethod.Other;

    /// <summary>
    /// A cash payment may keep part of the change as a tip: the cash received must cover amount + tip, and the change
    /// returned is what is left. UPI, card and other payments can carry a tip on top of the amount.
    /// The tip is never part of the amount, so the bill's ledger is unchanged by it.
    /// </summary>
    public static PaymentAmounts Calculate(long totalMinor, long paidMinor, PaymentMethod method,
        long amountMinor, long? cashTenderedMinor, PaymentPreferences preferences, long tipMinor = 0)
    {
        ArgumentNullException.ThrowIfNull(preferences);
        const long max = BillingCalculator.MaximumMinor;
        if (totalMinor <= 0 || totalMinor > max || paidMinor < 0 || paidMinor >= totalMinor)
            throw new ArgumentException("Bill has no remaining unpaid balance.");

        var outstanding = checked(totalMinor - paidMinor);
        if (amountMinor <= 0 || amountMinor > outstanding)
            throw new ArgumentException("Payment amount must be positive and cannot exceed the remaining balance.");

        var enabled = method switch
        {
            PaymentMethod.Cash => preferences.Cash,
            PaymentMethod.Upi => preferences.Upi,
            PaymentMethod.DebitCard => preferences.DebitCard,
            PaymentMethod.CreditCard => preferences.CreditCard,
            PaymentMethod.Due => preferences.Due,
            PaymentMethod.Other => preferences.Other,
            PaymentMethod.BankTransfer or PaymentMethod.Card or PaymentMethod.NetBanking or
                PaymentMethod.Wallet or PaymentMethod.OtherGateway => preferences.Verified,
            _ => false
        };
        if (!enabled) throw new ArgumentException("Payment method is invalid or disabled.");

        var remaining = checked(outstanding - amountMinor);
        if (tipMinor < 0 || tipMinor > max || (tipMinor > 0 && !TakesTip(method)))
            throw new ArgumentException("This payment method cannot carry a tip, or the tip is out of range.");
        if (method == PaymentMethod.Cash)
        {
            if (cashTenderedMinor is not long tender || tender > max || tender < checked(amountMinor + tipMinor))
                throw new ArgumentException("Cash tender must cover the payment amount and tip and remain within bounds.");
            return new(amountMinor, tender, tender - amountMinor - tipMinor, remaining);
        }

        if (cashTenderedMinor is not null) throw new ArgumentException("Noncash payment cannot include cash tender.");
        return new(amountMinor, null, 0, remaining);
    }
}
