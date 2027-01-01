using HospitalityOS.Domain.Constants;
using System.Data;
using System.Text.Json;
using HospitalityOS.Application.Billing;
using HospitalityOS.Application.Abstractions.Tenancy;
using Microsoft.Extensions.Configuration;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed partial class BillingRepository
{
    private static IssuedBill? ReadInvoiceSnapshot(string json)
    {
        using var document = JsonDocument.Parse(json);
        var root = document.RootElement;
        if (root.TryGetProperty("IssuedResult", out var legacy)) return legacy.Deserialize<IssuedBill>();
        if (!root.TryGetProperty("SessionInvoice", out var value) ||
            value.Deserialize<SessionInvoice>() is not { BillId: Guid id, BillNumber: string number,
                IssuedBy: Guid actor, IssuedAt: DateTimeOffset at, Coverage.Count: > 0, Lines.Count: > 0 } invoice)
            return null;
        var orders = invoice.Coverage.Select(o => o.OrderId).ToHashSet();
        if (orders.Count != invoice.Coverage.Count || invoice.Lines.Any(l => !orders.Contains(l.OrderId)))
            return null;
        return new(id, null, null, number, invoice.Currency, "issued", 0, invoice.CalculationVersion,
            invoice.Totals, invoice.Lines.Select(l => l.Line with { SourceOrderId = l.OrderId }).ToArray(),
            actor, at, invoice.SessionId, invoice.Coverage, invoice.CouponCode, invoice.CustomerTagName, invoice.PointsUsed, invoice.Complimentary);
    }

    public Task<BillingResult<HistoricalBillPage>> HistoryAsync(BillingScope scope,string? number,DateTimeOffset? from,DateTimeOffset? to,string? status,int offset,int limit,CancellationToken ct,string? customerPhone=null)
    {
        number=string.IsNullOrWhiteSpace(number)?null:number.Trim();
        status=string.IsNullOrWhiteSpace(status)?null:status.Trim();
        string? phone=null;
        if(!string.IsNullOrWhiteSpace(customerPhone)&&(phone=DiningCustomerRules.NormalizePhone(customerPhone)) is null)
            return Task.FromResult(new BillingResult<HistoricalBillPage>(BillingOutcome.Invalid,ErrorCode:"invalid_history_filter"));
        if(offset<0||offset>100000||limit is <1 or >100||number?.Length>100||
           (status is not null&&status is not ("issued" or "partially_paid" or "paid"))||
           (from.HasValue&&to.HasValue&&from.Value>=to.Value))
            return Task.FromResult(new BillingResult<HistoricalBillPage>(BillingOutcome.Invalid,ErrorCode:"invalid_history_filter"));
        return ReadBillAsync<HistoricalBillPage>(scope,scope.OutletId,async (c,tx,sql)=>{
            await using var cmd=sql("""
                SELECT b.id,b.order_id,b.bill_number,b.currency,b.status,b.total_minor,b.issued_at,COALESCE(o.status,
                    CASE WHEN EXISTS (SELECT FROM public.restaurant_bill_orders c
                        JOIN public.restaurant_orders x ON x.id=c.order_id
                        WHERE c.bill_id=b.id AND x.status<>'completed') THEN 'confirmed' ELSE 'completed' END),
                    s.closed_at IS NOT NULL,b.session_id,
                    -- Read through to_jsonb so history keeps working on a database without crm_customer_entry.sql.
                    to_jsonb(b)->>'customer_name',right(to_jsonb(b)->>'customer_phone',4),
                    b.policy_snapshot->'SessionInvoice'->>'Complimentary' IS NOT NULL,to_jsonb(b)->>'superseded_at' IS NOT NULL
                FROM public.restaurant_bills b
                LEFT JOIN public.restaurant_orders o ON o.id=b.order_id AND o.tenant_id=b.tenant_id AND o.outlet_id=b.outlet_id
                JOIN public.dining_sessions s ON s.id=COALESCE(b.session_id,o.session_id) AND s.tenant_id=b.tenant_id AND s.outlet_id=b.outlet_id
                WHERE b.tenant_id=@tenant AND b.outlet_id=@outlet
                  AND (@number IS NULL OR b.bill_number=@number
                    -- Staff may type only the last digits: 121 finds INV/000000121.
                    OR (@number ~ '^[0-9]{1,9}$' AND split_part(b.bill_number,'/',2)=lpad(@number,9,'0')))
                  AND (@from IS NULL OR b.issued_at>=@from)
                  AND (@to IS NULL OR b.issued_at<@to)
                  AND (@status IS NULL OR b.status=@status)
                  AND (@phone IS NULL OR to_jsonb(b)->>'customer_phone'=@phone)
                ORDER BY b.issued_at DESC,b.id DESC LIMIT @limit OFFSET @offset
                """);
            cmd.Parameters.AddWithValue("number",NpgsqlTypes.NpgsqlDbType.Text,(object?)number??DBNull.Value);
            cmd.Parameters.AddWithValue("from",NpgsqlTypes.NpgsqlDbType.TimestampTz,(object?)from?.ToUniversalTime()??DBNull.Value);
            cmd.Parameters.AddWithValue("to",NpgsqlTypes.NpgsqlDbType.TimestampTz,(object?)to?.ToUniversalTime()??DBNull.Value);
            cmd.Parameters.AddWithValue("status",NpgsqlTypes.NpgsqlDbType.Text,(object?)status??DBNull.Value);
            cmd.Parameters.AddWithValue("phone",NpgsqlTypes.NpgsqlDbType.Text,(object?)phone??DBNull.Value);
            cmd.Parameters.AddWithValue("limit",limit+1);cmd.Parameters.AddWithValue("offset",offset);
            var rows=new List<HistoricalBill>();
            await using var rd=await cmd.ExecuteReaderAsync(ct);
            while(await rd.ReadAsync(ct)) rows.Add(new(rd.GetGuid(0),rd.IsDBNull(1)?null:rd.GetGuid(1),rd.GetString(2),rd.GetString(3),rd.GetString(4),rd.GetInt64(5),rd.GetFieldValue<DateTimeOffset>(6),rd.GetString(7),rd.GetBoolean(8),rd.IsDBNull(9)?null:rd.GetGuid(9),
                rd.IsDBNull(10)?null:rd.GetString(10),rd.IsDBNull(11)?null:"••••"+rd.GetString(11),rd.GetBoolean(12),rd.GetBoolean(13)));
            return new(BillingOutcome.Success,new(rows.Take(limit).ToArray(),offset,limit,rows.Count>limit));
        },ct);
    }

    public Task<BillingResult<IssuedBill>> ByOrderAsync(BillingScope scope,Guid orderId,CancellationToken ct)
        => ReadBillAsync<IssuedBill>(scope,orderId,async (c,tx,sql)=>{
            await using var cmd=sql("SELECT id,policy_snapshot::text,status,version FROM public.restaurant_bills WHERE id IN (SELECT bill_id FROM public.restaurant_bill_orders WHERE order_id=@bill AND tenant_id=@tenant AND outlet_id=@outlet) AND tenant_id=@tenant AND outlet_id=@outlet AND superseded_at IS NULL ORDER BY issued_at DESC LIMIT 1");
            await using var rd=await cmd.ExecuteReaderAsync(ct);
            if(!await rd.ReadAsync(ct)) return new(BillingOutcome.NotFound,ErrorCode:"bill_not_found");
            var id=rd.GetGuid(0);
            var snapshot=rd.IsDBNull(1)?null:ReadInvoiceSnapshot(rd.GetString(1));
            if(snapshot is null || snapshot.Id!=id || (snapshot.OrderId!=orderId && snapshot.Coverage?.Any(o=>o.OrderId==orderId)!=true)) return new(BillingOutcome.Unavailable,ErrorCode:"snapshot_unavailable");
            return new(BillingOutcome.Success,snapshot with {Status=rd.GetString(2),Version=rd.GetInt64(3)});
        },ct);

    public Task<BillingResult<IssuedBill>> DetailAsync(BillingScope scope,Guid billId,CancellationToken ct)
        => ReadBillAsync<IssuedBill>(scope,billId,async (c,tx,sql)=>{
            await using var cmd=sql("SELECT policy_snapshot::text,status,version FROM public.restaurant_bills WHERE id=@bill AND tenant_id=@tenant AND outlet_id=@outlet");
            await using var rd=await cmd.ExecuteReaderAsync(ct);
            if(!await rd.ReadAsync(ct)) return new(BillingOutcome.NotFound,ErrorCode:"bill_not_found");
            var snapshot=rd.IsDBNull(0)?null:ReadInvoiceSnapshot(rd.GetString(0));
            if(snapshot is null || snapshot.Id!=billId) return new(BillingOutcome.Unavailable,ErrorCode:"snapshot_unavailable");
            return new(BillingOutcome.Success,snapshot with {Status=rd.GetString(1),Version=rd.GetInt64(2)});
        },ct);

    public Task<BillingResult<BillAuditPage>> EventsAsync(BillingScope scope,Guid billId,int offset,int limit,CancellationToken ct)
    {
        if(offset<0 || limit is <1 or >100)
            return Task.FromResult(new BillingResult<BillAuditPage>(BillingOutcome.Invalid,ErrorCode:"invalid_pagination"));
        return ReadBillAsync<BillAuditPage>(scope,billId,async (c,tx,sql)=>{
            await using(var exists=sql("SELECT 1 FROM public.restaurant_bills WHERE id=@bill AND tenant_id=@tenant AND outlet_id=@outlet"))
                if(await exists.ExecuteScalarAsync(ct) is null) return new(BillingOutcome.NotFound,ErrorCode:"bill_not_found");
            await using var cmd=sql("SELECT version,event_type,actor_id,occurred_at FROM public.restaurant_bill_events WHERE bill_id=@bill AND tenant_id=@tenant AND outlet_id=@outlet ORDER BY version LIMIT @limit OFFSET @offset");
            cmd.Parameters.AddWithValue("limit",limit+1);
            cmd.Parameters.AddWithValue("offset",offset);
            var events=new List<BillAuditEvent>();
            await using var rd=await cmd.ExecuteReaderAsync(ct);
            while(await rd.ReadAsync(ct))
                events.Add(new(rd.GetInt64(0),rd.GetString(1),rd.GetGuid(2),rd.GetFieldValue<DateTimeOffset>(3)));
            return new(BillingOutcome.Success,new(events.Take(limit).ToArray(),offset,limit,events.Count>limit));
        },ct);
    }

    private async Task<BillingResult<T>> ReadBillAsync<T>(BillingScope scope,Guid billId,
        Func<NpgsqlConnection,NpgsqlTransaction,Func<string,NpgsqlCommand>,Task<BillingResult<T>>> read,CancellationToken ct) where T:class
    {
        if(billId==Guid.Empty) return new(BillingOutcome.Invalid,ErrorCode:"invalid_bill_id");
        try
        {
            var connectionString = configuration.GetConnectionString("DefaultConnection");
            if (string.IsNullOrWhiteSpace(connectionString))
                return new(BillingOutcome.Unavailable, ErrorCode: "billing_storage_unavailable");
            await using var c = new NpgsqlConnection(connectionString);
            await c.OpenAsync(ct);
            await using var tx=await c.BeginTransactionAsync(IsolationLevel.RepeatableRead,ct);
            await LiveDiningRepository.Authorize(c,tx,scope.TenantId,scope.OutletId,scope.ActorId,Permissions.BillingRead,ct);
            NpgsqlCommand Sql(string statement)
            {
                var cmd=new NpgsqlCommand(statement,c,tx);
                cmd.Parameters.AddWithValue("bill",billId);
                cmd.Parameters.AddWithValue("tenant",scope.TenantId);
                cmd.Parameters.AddWithValue("outlet",scope.OutletId);
                return cmd;
            }
            var result=await read(c,tx,Sql);
            await tx.CommitAsync(ct);
            return result;
        }
        catch(LiveDiningAccessException){return new(BillingOutcome.Forbidden,ErrorCode:"access_denied");}
        catch(NpgsqlException){return new(BillingOutcome.Unavailable,ErrorCode:"billing_storage_unavailable");}
        catch(JsonException){return new(BillingOutcome.Unavailable,ErrorCode:"snapshot_unavailable");}
    }
}
