using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Application.Billing;
using System.Text.Json;
using Microsoft.Extensions.Configuration;
using Npgsql;
using System.Globalization;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed partial class BillingRepository
{
    private sealed record ReceiptPolicy(string Series,string SellerLegalName,string SellerAddress,string Gstin,int PaperWidth=80,string Footer="",bool ShowPayment=true,ReceiptLayout? Layout=null);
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

    private static async Task<(bool HasRows, Dictionary<string, GstPolicy> Approved)> LoadDbTaxPoliciesAsync(
        NpgsqlConnection c,
        NpgsqlTransaction tx,
        Guid tenant,
        Guid outlet,
        CancellationToken ct)
    {
        var policies = new Dictionary<string, GstPolicy>(StringComparer.OrdinalIgnoreCase);
        var hasRows = false;
        try
        {
            await using var cmd = new NpgsqlCommand("""
                SELECT tax_category, treatment, price_mode, cgst_bps, sgst_bps, igst_bps, is_approved
                FROM public.outlet_tax_policies
                WHERE tenant_id = @tenant AND outlet_id = @outlet
                """, c, tx);
            cmd.Parameters.AddWithValue("tenant", tenant);
            cmd.Parameters.AddWithValue("outlet", outlet);
            await using var rd = await cmd.ExecuteReaderAsync(ct);
            while (await rd.ReadAsync(ct))
            {
                hasRows = true;
                if (!rd.GetBoolean(6)) continue;
                var category = rd.GetString(0).Trim().ToLowerInvariant();
                if (!OutletTaxPolicyRules.TryParseTreatment(rd.GetString(1), out var treatment) ||
                    !OutletTaxPolicyRules.TryParsePriceMode(rd.GetString(2), out var mode))
                    continue;
                policies[category] = new GstPolicy(treatment, mode, rd.GetInt32(3), rd.GetInt32(4), rd.GetInt32(5));
            }
        }
        catch (PostgresException ex) when (ex.SqlState == "42P01")
        {
            return (false, policies);
        }
        return (hasRows, policies);
    }

    private static async Task<ReceiptPolicy?> ReadDbReceiptPolicyAsync(
        NpgsqlConnection c,
        NpgsqlTransaction tx,
        Guid tenant,
        Guid outlet,
        CancellationToken ct)
    {
        await using var cmd = new NpgsqlCommand("""
            SELECT COALESCE(NULLIF(btrim(t.legal_name), ''), NULLIF(btrim(t.name), '')),
                   NULLIF(btrim(o.name), ''),
                   NULLIF(btrim(o.address), ''),
                   NULLIF(btrim(o.city), ''),
                   NULLIF(btrim(o.state), ''),
                   NULLIF(btrim(o.pincode), ''),
                   NULLIF(btrim(o.gst_number), ''),
                   NULLIF(btrim(o.invoice_prefix), '')
            FROM public.tenants t
            JOIN public.outlets o ON o.tenant_id = t.id
            WHERE t.id = @tenant AND o.id = @outlet
            """, c, tx);
        cmd.Parameters.AddWithValue("tenant", tenant);
        cmd.Parameters.AddWithValue("outlet", outlet);
        await using var rd = await cmd.ExecuteReaderAsync(ct);
        if (!await rd.ReadAsync(ct)) return null;

        var sellerLegalName = rd.IsDBNull(0) ? null : rd.GetString(0);
        if (string.IsNullOrWhiteSpace(sellerLegalName)) return null;

        var outletName = rd.IsDBNull(1) ? string.Empty : rd.GetString(1);
        var parts = new[]
        {
            rd.IsDBNull(2) ? null : rd.GetString(2),
            rd.IsDBNull(3) ? null : rd.GetString(3),
            rd.IsDBNull(4) ? null : rd.GetString(4),
            rd.IsDBNull(5) ? null : rd.GetString(5)
        }.Where(x => !string.IsNullOrWhiteSpace(x)).ToArray();

        var sellerAddress = parts.Length > 0 ? string.Join(", ", parts) : outletName;
        if (string.IsNullOrWhiteSpace(sellerAddress)) return null;

        var gstin = rd.IsDBNull(6) ? "UNREGISTERED" : rd.GetString(6);
        var rawPrefix = rd.IsDBNull(7) ? null : rd.GetString(7).ToUpperInvariant();
        var series = !string.IsNullOrWhiteSpace(rawPrefix) &&
                     rawPrefix.Length <= 6 &&
                     rawPrefix.All(char.IsAsciiLetterOrDigit)
            ? rawPrefix
            : "POS";

        return new ReceiptPolicy(series, sellerLegalName, sellerAddress, gstin);
    }

    private static async Task<ReceiptPolicy> CaptureReceiptLayoutAsync(NpgsqlConnection c,NpgsqlTransaction tx,Guid tenant,Guid outlet,ReceiptPolicy policy,CancellationToken ct)
    {
        // to_jsonb reads the layout columns by name, so a database without the bill layout update still issues bills.
        await using var cmd=new NpgsqlCommand("""
            SELECT t.receipt_paper_width,t.receipt_footer,t.receipt_show_payment,
                   NULLIF(btrim(t.name),''),NULLIF(btrim(o.name),''),NULLIF(btrim(o.phone),''),NULLIF(btrim(o.fssai_number),''),
                   t.receipt_show_gstin,t.receipt_show_fssai,t.receipt_show_address,t.receipt_show_phone,t.receipt_show_legal_name,
                   COALESCE(j->>'receipt_header',''),COALESCE(j->>'receipt_header_align','center'),COALESCE(j->>'receipt_text_size','normal'),
                   COALESCE((j->>'receipt_show_item_rate')::boolean,true),COALESCE((j->>'receipt_show_modifiers')::boolean,true),
                   COALESCE((j->>'receipt_show_item_tax')::boolean,false),
                   COALESCE((j->>'receipt_show_customer')::boolean,true),COALESCE((j->>'receipt_show_delivery_address')::boolean,true),
                   COALESCE((j->>'receipt_show_waiter')::boolean,true)
            FROM public.tenants t JOIN public.outlets o ON o.tenant_id=t.id CROSS JOIN LATERAL to_jsonb(t) j
            WHERE t.id=@tenant AND o.id=@outlet
            """,c,tx);
        cmd.Parameters.AddWithValue("tenant",tenant);
        cmd.Parameters.AddWithValue("outlet",outlet);
        await using var rd=await cmd.ExecuteReaderAsync(ct);
        if(!await rd.ReadAsync(ct))throw new InvalidOperationException("Receipt preferences unavailable.");
        var width=rd.GetInt32(0);var footer=rd.GetString(1);
        if(width is not (58 or 80)||footer.Length>200||footer.Any(char.IsControl))throw new InvalidOperationException("Invalid receipt preferences.");
        string? Text(int i)=>rd.IsDBNull(i)?null:rd.GetString(i);
        return policy with {PaperWidth=width,Footer=footer,ShowPayment=rd.GetBoolean(2),Layout=new(Text(3),Text(4),Text(5),Text(6),
            rd.GetBoolean(7),rd.GetBoolean(8),rd.GetBoolean(9),rd.GetBoolean(10),rd.GetBoolean(11),
            rd.GetString(12),rd.GetString(13),rd.GetString(14),rd.GetBoolean(15),rd.GetBoolean(16),rd.GetBoolean(17),
            rd.GetBoolean(18),rd.GetBoolean(19),rd.GetBoolean(20))};
    }

    public Task<BillingResult<BillReceipt>> ReceiptAsync(BillingScope scope,Guid billId,CancellationToken ct)
        => ReadBillAsync<BillReceipt>(scope,billId,async(c,tx,sql)=>{
            IssuedBill bill;ReceiptPolicy seller;
            string? customerName=null,customerPhone=null,deliveryAddress=null,waiterName=null;CustomerBusiness? business=null;
            await using(var cmd=sql("""
                SELECT policy_snapshot::text,receipt_snapshot::text,status,version,to_jsonb(b)->>'customer_name',to_jsonb(b)->>'customer_phone',to_jsonb(b)->>'delivery_address',
                       (SELECT COALESCE(NULLIF(btrim(pr.full_name),''), NULLIF(btrim(pr.email),''), initcap(replace(m.role,'_',' ')))
                        FROM public.dining_sessions s
                        LEFT JOIN public.restaurant_orders o ON o.id=b.order_id AND o.tenant_id=b.tenant_id
                        LEFT JOIN public.tenant_members m ON m.id=NULLIF(to_jsonb(s)->>'waiter_member_id','')::uuid AND m.tenant_id=s.tenant_id
                        LEFT JOIN public.profiles pr ON pr.id=m.user_id
                        WHERE s.id=COALESCE(b.session_id,o.session_id) AND s.tenant_id=b.tenant_id AND s.outlet_id=b.outlet_id),
                       to_jsonb(b)->>'customer_gstin' IS NOT NULL,to_jsonb(b)->>'customer_gstin',to_jsonb(b)->>'customer_business_name',to_jsonb(b)->>'customer_business_address'
                FROM public.restaurant_bills b WHERE id=@bill AND tenant_id=@tenant AND outlet_id=@outlet
                """))
            await using(var rd=await cmd.ExecuteReaderAsync(ct)){
                if(!await rd.ReadAsync(ct))return new(BillingOutcome.NotFound,ErrorCode:"bill_not_found");
                var snapshot=rd.IsDBNull(0)?null:ReadInvoiceSnapshot(rd.GetString(0));
                using var json=JsonDocument.Parse(rd.GetString(1));
                var policy=JsonSerializer.Deserialize<ReceiptPolicy>(rd.GetString(1));
                if(snapshot is null||snapshot.Id!=billId||snapshot.Currency!="INR"||policy is null||string.IsNullOrWhiteSpace(policy.SellerLegalName)||string.IsNullOrWhiteSpace(policy.SellerAddress)||string.IsNullOrWhiteSpace(policy.Gstin))
                    return new(BillingOutcome.Unavailable,ErrorCode:"snapshot_unavailable");
                // Older invoices did not snapshot presentation preferences. Use explicit historical fallback, not current settings.
                seller=json.RootElement.TryGetProperty("PaperWidth",out _)?policy:policy with {PaperWidth=80,Footer="",ShowPayment=true};
                if(seller.PaperWidth is not (58 or 80)||seller.Footer is null||seller.Footer.Length>200||seller.Footer.Any(char.IsControl))return new(BillingOutcome.Unavailable,ErrorCode:"snapshot_unavailable");
                bill=snapshot with {Status=rd.GetString(2),Version=rd.GetInt64(3)};
                customerName=rd.IsDBNull(4)?null:rd.GetString(4);
                customerPhone=rd.IsDBNull(5)?null:rd.GetString(5);
                deliveryAddress=rd.IsDBNull(6)?null:rd.GetString(6);
                waiterName=rd.IsDBNull(7)?null:rd.GetString(7);
                business=CustomerRepository.ReadBusiness(rd,8);
            }
            var payments=new List<RecordedPayment>();
            await using(var cmd=sql("SELECT "+PaymentColumns+" FROM public.restaurant_bill_payments WHERE bill_id=@bill AND tenant_id=@tenant AND outlet_id=@outlet ORDER BY resulting_bill_version"))
            await using(var rd=await cmd.ExecuteReaderAsync(ct))while(await rd.ReadAsync(ct))payments.Add(ReadPayment(rd));
            var paid=payments.Sum(p=>p.AmountMinor);var total=bill.Totals.TotalMinor;
            if(!PaymentCalculator.ValidLedger(total,bill.Status,bill.Version,payments))return new(BillingOutcome.Unavailable,ErrorCode:"payment_record_unavailable");
            var points=await LoyaltyLedger.EarnedOnBillAsync(c,tx,scope,billId,bill.Status=="paid",ct);
            return new(BillingOutcome.Success,new(bill,seller.SellerLegalName,seller.SellerAddress,seller.Gstin,seller.PaperWidth,seller.Footer,seller.ShowPayment,paid,total-paid,seller.ShowPayment?payments.ToArray():Array.Empty<RecordedPayment>(),payments.Where(p=>p.Method==PaymentMethod.Due).Sum(p=>p.AmountMinor),seller.Layout,customerName,customerPhone,deliveryAddress,waiterName,business,points));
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
