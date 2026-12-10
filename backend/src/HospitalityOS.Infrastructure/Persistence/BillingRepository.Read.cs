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
    public Task<BillingResult<HistoricalBillPage>> HistoryAsync(BillingScope scope,string? number,DateTimeOffset? from,DateTimeOffset? to,string? status,int offset,int limit,CancellationToken ct)
    {
        number=string.IsNullOrWhiteSpace(number)?null:number.Trim();
        status=string.IsNullOrWhiteSpace(status)?null:status.Trim();
        if(offset<0||offset>100000||limit is <1 or >100||number?.Length>100||
           (status is not null&&status is not ("issued" or "partially_paid" or "paid"))||
           (from.HasValue&&to.HasValue&&from.Value>=to.Value))
            return Task.FromResult(new BillingResult<HistoricalBillPage>(BillingOutcome.Invalid,ErrorCode:"invalid_history_filter"));
        return ReadBillAsync<HistoricalBillPage>(scope,scope.OutletId,async (c,tx,sql)=>{
            await using var cmd=sql("""
                SELECT b.id,b.order_id,b.bill_number,b.currency,b.status,b.total_minor,b.issued_at,o.status,s.closed_at IS NOT NULL
                FROM public.restaurant_bills b
                JOIN public.restaurant_orders o ON o.id=b.order_id AND o.tenant_id=b.tenant_id AND o.outlet_id=b.outlet_id
                JOIN public.dining_sessions s ON s.id=o.session_id AND s.tenant_id=o.tenant_id AND s.outlet_id=o.outlet_id
                WHERE b.tenant_id=@tenant AND b.outlet_id=@outlet
                  AND (@number IS NULL OR b.bill_number=@number)
                  AND (@from IS NULL OR b.issued_at>=@from)
                  AND (@to IS NULL OR b.issued_at<@to)
                  AND (@status IS NULL OR b.status=@status)
                ORDER BY b.issued_at DESC,b.id DESC LIMIT @limit OFFSET @offset
                """);
            cmd.Parameters.AddWithValue("number",NpgsqlTypes.NpgsqlDbType.Text,(object?)number??DBNull.Value);
            cmd.Parameters.AddWithValue("from",NpgsqlTypes.NpgsqlDbType.TimestampTz,(object?)from?.ToUniversalTime()??DBNull.Value);
            cmd.Parameters.AddWithValue("to",NpgsqlTypes.NpgsqlDbType.TimestampTz,(object?)to?.ToUniversalTime()??DBNull.Value);
            cmd.Parameters.AddWithValue("status",NpgsqlTypes.NpgsqlDbType.Text,(object?)status??DBNull.Value);
            cmd.Parameters.AddWithValue("limit",limit+1);cmd.Parameters.AddWithValue("offset",offset);
            var rows=new List<HistoricalBill>();
            await using var rd=await cmd.ExecuteReaderAsync(ct);
            while(await rd.ReadAsync(ct)) rows.Add(new(rd.GetGuid(0),rd.GetGuid(1),rd.GetString(2),rd.GetString(3),rd.GetString(4),rd.GetInt64(5),rd.GetFieldValue<DateTimeOffset>(6),rd.GetString(7),rd.GetBoolean(8)));
            return new(BillingOutcome.Success,new(rows.Take(limit).ToArray(),offset,limit,rows.Count>limit));
        },ct);
    }

    public Task<BillingResult<IssuedBill>> ByOrderAsync(BillingScope scope,Guid orderId,CancellationToken ct)
        => ReadBillAsync<IssuedBill>(scope,orderId,async (c,tx,sql)=>{
            await using var cmd=sql("SELECT id,policy_snapshot->>'IssuedResult',status,version FROM public.restaurant_bills WHERE order_id=@bill AND tenant_id=@tenant AND outlet_id=@outlet");
            await using var rd=await cmd.ExecuteReaderAsync(ct);
            if(!await rd.ReadAsync(ct)) return new(BillingOutcome.NotFound,ErrorCode:"bill_not_found");
            var id=rd.GetGuid(0);
            var snapshot=rd.IsDBNull(1)?null:JsonSerializer.Deserialize<IssuedBill>(rd.GetString(1));
            if(snapshot is null || snapshot.Id!=id || snapshot.OrderId!=orderId) return new(BillingOutcome.Unavailable,ErrorCode:"snapshot_unavailable");
            return new(BillingOutcome.Success,snapshot with {Status=rd.GetString(2),Version=rd.GetInt64(3)});
        },ct);

    public Task<BillingResult<IssuedBill>> DetailAsync(BillingScope scope,Guid billId,CancellationToken ct)
        => ReadBillAsync<IssuedBill>(scope,billId,async (c,tx,sql)=>{
            await using var cmd=sql("SELECT policy_snapshot->>'IssuedResult',status,version FROM public.restaurant_bills WHERE id=@bill AND tenant_id=@tenant AND outlet_id=@outlet");
            await using var rd=await cmd.ExecuteReaderAsync(ct);
            if(!await rd.ReadAsync(ct)) return new(BillingOutcome.NotFound,ErrorCode:"bill_not_found");
            var snapshot=rd.IsDBNull(0)?null:JsonSerializer.Deserialize<IssuedBill>(rd.GetString(0));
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
