using HospitalityOS.Application.Abstractions.Tenancy;

namespace HospitalityOS.Application.Billing;

/// <summary>PointsEarned is what the bill earned; until it is paid, what it will earn if paid in full.</summary>
public sealed record BillReceipt(IssuedBill Bill,string SellerLegalName,string SellerAddress,string Gstin,int PaperWidth,string Footer,bool ShowPayment,long PaidMinor,long RemainingMinor,IReadOnlyList<RecordedPayment> Payments,long DueMinor=0,ReceiptLayout? Layout=null,string? CustomerName=null,string? CustomerPhone=null,string? DeliveryAddress=null,string? WaiterName=null,CustomerBusiness? CustomerBusiness=null,long PointsEarned=0);
/// <summary>
/// How the bill looks on paper: the restaurant's receipt settings and the outlet details they show, as they were when the
/// bill was issued. Null on bills issued before the layout was kept.
/// </summary>
public sealed record ReceiptLayout(string? TradingName,string? OutletName,string? Phone,string? Fssai,
    bool ShowGstin,bool ShowFssai,bool ShowAddress,bool ShowPhone,bool ShowLegalName,
    string Header="",string HeaderAlign="center",string TextSize="normal",bool ShowItemRate=true,bool ShowModifiers=true,bool ShowItemTax=false,
    bool ShowCustomer=true,bool ShowDeliveryAddress=true,bool ShowWaiter=true);
public interface IBillReceiptRepository
{
    Task<BillingResult<BillReceipt>> ReceiptAsync(BillingScope scope,Guid billId,CancellationToken ct);
}
