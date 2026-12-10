using HospitalityOS.Application.Billing;
using System.Text.Json;
using Microsoft.Extensions.Configuration;
using Npgsql;
using System.Globalization;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed partial class BillingRepository
{
    private sealed record ReceiptPolicy(string Series,string SellerLegalName,string SellerAddress,string Gstin,int PaperWidth=80,string Footer="",bool ShowPayment=true);
    private static ReceiptPolicy? ReadReceiptPolicy(IConfiguration section)
    {
        var r=section.GetSection("Receipt");
        var series=r["Series"];var name=r["SellerLegalName"];var address=r["SellerAddress"];var gstin=r["Gstin"];
        if(!string.Equals(r["Approved"],"true",StringComparison.OrdinalIgnoreCase) ||
           string.IsNullOrWhiteSpace(series) || series.Length>6 || series.Any(c=>!char.IsAsciiLetterOrDigit(c)) ||
           string.IsNullOrWhiteSpace(name) || string.IsNullOrWhiteSpace(address) || string.IsNullOrWhiteSpace(gstin))
            return null;
        return new(series,name,address,gstin);
    }

    private static async Task<ReceiptPolicy> CaptureReceiptLayoutAsync(NpgsqlConnection c,NpgsqlTransaction tx,Guid tenant,ReceiptPolicy policy,CancellationToken ct)
    {
        await using var cmd=new NpgsqlCommand("SELECT receipt_paper_width,receipt_footer,receipt_show_payment FROM public.tenants WHERE id=@tenant",c,tx);
        cmd.Parameters.AddWithValue("tenant",tenant);
        await using var rd=await cmd.ExecuteReaderAsync(ct);
        if(!await rd.ReadAsync(ct))throw new InvalidOperationException("Receipt preferences unavailable.");
        var width=rd.GetInt32(0);var footer=rd.GetString(1);
        if(width is not (58 or 80)||footer.Length>200||footer.Any(char.IsControl))throw new InvalidOperationException("Invalid receipt preferences.");
        return policy with {PaperWidth=width,Footer=footer,ShowPayment=rd.GetBoolean(2)};
    }

    public Task<BillingResult<BillReceipt>> ReceiptAsync(BillingScope scope,Guid billId,CancellationToken ct)
        => ReadBillAsync<BillReceipt>(scope,billId,async(c,tx,sql)=>{
            IssuedBill bill;ReceiptPolicy seller;
            await using(var cmd=sql("SELECT policy_snapshot->>'IssuedResult',receipt_snapshot::text,status,version FROM public.restaurant_bills WHERE id=@bill AND tenant_id=@tenant AND outlet_id=@outlet"))
            await using(var rd=await cmd.ExecuteReaderAsync(ct)){
                if(!await rd.ReadAsync(ct))return new(BillingOutcome.NotFound,ErrorCode:"bill_not_found");
                var snapshot=rd.IsDBNull(0)?null:JsonSerializer.Deserialize<IssuedBill>(rd.GetString(0));
                using var json=JsonDocument.Parse(rd.GetString(1));
                var policy=JsonSerializer.Deserialize<ReceiptPolicy>(rd.GetString(1));
                if(snapshot is null||snapshot.Id!=billId||snapshot.Currency!="INR"||policy is null||string.IsNullOrWhiteSpace(policy.SellerLegalName)||string.IsNullOrWhiteSpace(policy.SellerAddress)||string.IsNullOrWhiteSpace(policy.Gstin))
                    return new(BillingOutcome.Unavailable,ErrorCode:"snapshot_unavailable");
                // Older invoices did not snapshot presentation preferences. Use explicit historical fallback, not current settings.
                seller=json.RootElement.TryGetProperty("PaperWidth",out _)?policy:policy with {PaperWidth=80,Footer="",ShowPayment=true};
                if(seller.PaperWidth is not (58 or 80)||seller.Footer is null||seller.Footer.Length>200||seller.Footer.Any(char.IsControl))return new(BillingOutcome.Unavailable,ErrorCode:"snapshot_unavailable");
                bill=snapshot with {Status=rd.GetString(2),Version=rd.GetInt64(3)};
            }
            var payments=new List<RecordedPayment>();
            await using(var cmd=sql("SELECT "+PaymentColumns+" FROM public.restaurant_bill_payments WHERE bill_id=@bill AND tenant_id=@tenant AND outlet_id=@outlet ORDER BY resulting_bill_version"))
            await using(var rd=await cmd.ExecuteReaderAsync(ct))while(await rd.ReadAsync(ct))payments.Add(ReadPayment(rd));
            var paid=payments.Sum(p=>p.AmountMinor);var total=bill.Totals.TotalMinor;
            if(paid>total||(bill.Status=="paid"&&paid!=total)||(bill.Status=="issued"&&paid!=0)||(bill.Status=="partially_paid"&&(paid<=0||paid>=total)))return new(BillingOutcome.Unavailable,ErrorCode:"payment_record_unavailable");
            return new(BillingOutcome.Success,new(bill,seller.SellerLegalName,seller.SellerAddress,seller.Gstin,seller.PaperWidth,seller.Footer,seller.ShowPayment,paid,total-paid,seller.ShowPayment?payments.ToArray():Array.Empty<RecordedPayment>()));
        },ct);

    // Must be invoked inside the issuance transaction after authorization and outlet locking.
    private static async Task<string> AllocateNumberAsync(NpgsqlConnection c,NpgsqlTransaction tx,Guid tenant,Guid outlet,string series,CancellationToken ct)
    {
        await using var cmd=new NpgsqlCommand("""
            INSERT INTO public.restaurant_bill_sequences(tenant_id,outlet_id,series,next_number)
            VALUES(@tenant,@outlet,@series,2)
            ON CONFLICT(tenant_id,outlet_id,series) DO UPDATE
            SET next_number=restaurant_bill_sequences.next_number+1
            WHERE restaurant_bill_sequences.next_number<=999999999
            RETURNING next_number-1
            """,c,tx);
        cmd.Parameters.AddWithValue("tenant",tenant);
        cmd.Parameters.AddWithValue("outlet",outlet);
        cmd.Parameters.AddWithValue("series",series);
        if(await cmd.ExecuteScalarAsync(ct) is not long number)
            throw new InvalidOperationException("Invoice series exhausted.");
        return series+"/"+number.ToString("D9",CultureInfo.InvariantCulture);
    }
}
