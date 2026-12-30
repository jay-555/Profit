namespace HospitalityOS.Application.Billing;

public sealed record OutletPaymentPolicy(long Version, bool Inherit, bool Cash, bool Upi,
    bool DebitCard, bool CreditCard, bool BankTransfer, bool Online, string Payee, string Terminal, string Gateway = "razorpay")
{
    public bool Allows(string method) => method switch
    {
        "cash" => Cash,
        "upi" => Upi,
        "debit_card" => DebitCard,
        "credit_card" => CreditCard,
        "bank_transfer" => BankTransfer,
        "gateway" => Online,
        _ => false
    };

    public bool Valid => Gateway is ("razorpay" or "cashfree") && Version >= 0 && Payee is { Length: <= 120 } && Terminal is { Length: <= 64 }
        && (Inherit || Cash || Upi || DebitCard || CreditCard || BankTransfer || Online)
        && (Inherit || !(Upi || BankTransfer) || !string.IsNullOrWhiteSpace(Payee))
        && (Inherit || !(DebitCard || CreditCard) || !string.IsNullOrWhiteSpace(Terminal));
}

public sealed record StartPayment(Guid OperationId, long ExpectedVersion, long AmountMinor, string Method, string? CustomerPhone = null, string? ExpectedGateway = null)
{
    public bool ValidCashfreeDetails => AmountMinor >= 100 && CustomerPhone is {Length:10}
        && CustomerPhone[0] is >= '6' and <= '9' && CustomerPhone.All(char.IsAsciiDigit);
}
public sealed record CashfreeBinding(string Merchant, string Auth);
/// <summary>
/// How a held payment is closed. With a reference, staff say they found it with the merchant. A UPI or card payment may also be
/// recorded without one, on the word of the person who took it; it then has no reference and never claims a merchant check.
/// </summary>
public sealed record VerifyPayment(string? Reference, bool MerchantConfirmed)
{
    public string? CleanReference => Reference?.Trim().ToUpperInvariant();

    public bool Valid(bool reject)
    {
        if (CleanReference is not { } reference) return !reject && !MerchantConfirmed;
        return reference.Length is >= 5 and <= 64 &&
            (reject || (MerchantConfirmed && reference.All(ch => char.IsAsciiLetterOrDigit(ch) || ch is '-' or '/')));
    }

    /// <summary>A bank transfer is only known from its reference, so it always needs one.</summary>
    public static bool MayOmitReference(string method) => method is "upi" or "debit_card" or "credit_card";
}

public static class PaymentReservation
{
    public static bool Fits(long remaining, long held, long requested) =>
        remaining is > 0 and <= BillingCalculator.MaximumMinor && held >= 0 && held <= remaining
        && requested > 0 && requested <= remaining - held;
}
