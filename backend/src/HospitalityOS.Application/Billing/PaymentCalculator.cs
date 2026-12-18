namespace HospitalityOS.Application.Billing;

public enum PaymentMethod { Cash, Upi, DebitCard, CreditCard }
public sealed record PaymentPreferences(bool Cash, bool Upi, bool DebitCard, bool CreditCard);
public sealed record PaymentAmounts(long AmountMinor, long? CashTenderedMinor, long ChangeMinor, long RemainingMinor);

public static class PaymentCalculator
{
    public static bool ValidLedger(long total, string status, long version, IReadOnlyList<RecordedPayment> payments)
    {
        if (total < 0 || total > BillingCalculator.MaximumMinor || version != payments.Count) return false;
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
        long amountMinor, long? cashTenderedMinor, PaymentPreferences preferences)
    {
        if (totalMinor <= 0 || totalMinor > BillingCalculator.MaximumMinor || paidMinor < 0 ||
            paidMinor >= totalMinor || amountMinor <= 0 || amountMinor > totalMinor - paidMinor)
            throw new ArgumentException("Payment must be positive and within the outstanding balance.");
        var tender = Calculate(amountMinor, 0, method, amountMinor, cashTenderedMinor, preferences);
        return tender with { RemainingMinor = totalMinor - paidMinor - amountMinor };
    }

    public static PaymentAmounts Calculate(long totalMinor, long paidMinor, PaymentMethod method,
        long amountMinor, long? cashTenderedMinor, PaymentPreferences preferences)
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
            _ => false
        };
        if (!enabled) throw new ArgumentException("Payment method is invalid or disabled.");

        var remaining = checked(outstanding - amountMinor);
        if (method == PaymentMethod.Cash)
        {
            if (cashTenderedMinor is not long tender || tender < amountMinor || tender > max)
                throw new ArgumentException("Cash tender must cover the payment amount and remain within bounds.");
            return new(amountMinor, tender, tender - amountMinor, remaining);
        }

        if (cashTenderedMinor is not null) throw new ArgumentException("Noncash payment cannot include cash tender.");
        return new(amountMinor, null, 0, remaining);
    }
}
