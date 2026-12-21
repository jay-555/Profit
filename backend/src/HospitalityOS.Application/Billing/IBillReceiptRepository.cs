namespace HospitalityOS.Application.Billing;

public sealed record BillReceipt(IssuedBill Bill,string SellerLegalName,string SellerAddress,string Gstin,int PaperWidth,string Footer,bool ShowPayment,long PaidMinor,long RemainingMinor,IReadOnlyList<RecordedPayment> Payments,long DueMinor=0);
public interface IBillReceiptRepository
{
    Task<BillingResult<BillReceipt>> ReceiptAsync(BillingScope scope,Guid billId,CancellationToken ct);
}
