using Microsoft.Extensions.Configuration;
using Npgsql;
using System.Globalization;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed partial class BillingRepository
{
    private sealed record ReceiptPolicy(string Series,string SellerLegalName,string SellerAddress,string Gstin);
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
