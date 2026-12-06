using HospitalityOS.Application.Abstractions.Tenancy;
using Microsoft.Extensions.Configuration;
using Npgsql;
namespace HospitalityOS.Infrastructure.Persistence;
public sealed class LiveDiningRepository(IConfiguration configuration) : ILiveDiningRepository
{
    private NpgsqlConnection Connection() => new(configuration.GetConnectionString("DefaultConnection") ?? throw new InvalidOperationException("Missing database connection"));
    private static NpgsqlCommand Command(NpgsqlConnection c, NpgsqlTransaction tx, string sql, Guid tenant, Guid outlet, Guid actor, Guid table = default)
    {
        var cmd = new NpgsqlCommand(sql,c,tx);
        cmd.Parameters.AddWithValue("tenant",tenant); cmd.Parameters.AddWithValue("outlet",outlet);
        cmd.Parameters.AddWithValue("actor",actor); cmd.Parameters.AddWithValue("table",table);
        return cmd;
    }
    private static async Task Authorize(NpgsqlConnection c,NpgsqlTransaction tx,Guid tenant,Guid outlet,Guid actor,CancellationToken ct)
    {
        await using var cmd = Command(c,tx,"""
            SELECT 1 FROM public.tenants t JOIN public.outlets o ON o.tenant_id=t.id
            JOIN public.tenant_members m ON m.tenant_id=t.id
            WHERE t.id=@tenant AND t.is_active AND o.id=@outlet AND o.is_active
              AND m.user_id=@actor AND m.is_active AND m.role='owner'
            FOR SHARE OF t,o,m
            """,tenant,outlet,actor);
        if(await cmd.ExecuteScalarAsync(ct) is null) throw new LiveDiningAccessException();
    }
    public async Task<IReadOnlyList<LiveTableDto>> ReadAsync(Guid tenant,Guid outlet,Guid actor,CancellationToken ct)
    {
        try {
            await using var c=Connection(); await c.OpenAsync(ct); await using var tx=await c.BeginTransactionAsync(ct);
            await Authorize(c,tx,tenant,outlet,actor,ct);
            await using var cmd=Command(c,tx,"""
                SELECT d.id,a.id,a.name,d.label,d.seats,coalesce(l.status,'available'),coalesce(l.version,0),s.id,s.guest_count
                FROM public.dining_tables d JOIN public.dining_areas a ON a.id=d.area_id AND a.outlet_id=d.outlet_id
                LEFT JOIN public.live_dining_tables l ON l.table_id=d.id AND l.tenant_id=@tenant AND l.outlet_id=@outlet
                LEFT JOIN public.dining_sessions s ON s.table_id=l.table_id AND s.tenant_id=@tenant AND s.outlet_id=@outlet AND s.closed_at IS NULL
                WHERE d.outlet_id=@outlet ORDER BY a.name,d.label
                """,tenant,outlet,actor);
            var rows=new List<LiveTableDto>();
            await using(var rd=await cmd.ExecuteReaderAsync(ct)) while(await rd.ReadAsync(ct))
                rows.Add(new(rd.GetGuid(0),rd.GetGuid(1),rd.GetString(2),rd.GetString(3),rd.GetInt32(4),rd.GetString(5),rd.GetInt64(6),rd.IsDBNull(7)?null:rd.GetGuid(7),rd.IsDBNull(8)?null:rd.GetInt32(8)));
            await tx.CommitAsync(ct); return rows;
        } catch(PostgresException e) when(e.SqlState==PostgresErrorCodes.UndefinedTable) { throw new LiveDiningUnavailableException(); }
    }
    public async Task<LiveTableResult> ChangeAsync(Guid tenant,Guid outlet,Guid actor,Guid table,LiveTableAction action,long version,int? guests,CancellationToken ct)
    {
        if(version<0 || (action==LiveTableAction.Open && (guests is null or <1 or >99))) return new(400,"Invalid version or guest count.");
        try {
            await using var c=Connection(); await c.OpenAsync(ct); await using var tx=await c.BeginTransactionAsync(ct);
            await Authorize(c,tx,tenant,outlet,actor,ct);
            NpgsqlCommand Sql(string sql)=>Command(c,tx,sql,tenant,outlet,actor,table);
            await using var lockTable=Sql("""
                SELECT d.seats FROM public.dining_tables d JOIN public.dining_areas a ON a.id=d.area_id AND a.outlet_id=d.outlet_id
                WHERE d.id=@table AND d.outlet_id=@outlet FOR UPDATE OF d
                """);
            if(await lockTable.ExecuteScalarAsync(ct) is not int seats) return new(404,"Table not found.");
            if(action==LiveTableAction.Open && guests>seats) return new(400,"Guest count exceeds capacity.");
            await using(var init=Sql("INSERT INTO public.live_dining_tables(table_id,tenant_id,outlet_id) VALUES(@table,@tenant,@outlet) ON CONFLICT(table_id) DO NOTHING")) await init.ExecuteNonQueryAsync(ct);
            string status; long current; bool active;
            await using(var read=Sql("""
                SELECT l.status,l.version,EXISTS(SELECT 1 FROM public.dining_sessions s WHERE s.table_id=l.table_id AND s.tenant_id=@tenant AND s.outlet_id=@outlet AND s.closed_at IS NULL)
                FROM public.live_dining_tables l WHERE l.table_id=@table AND l.tenant_id=@tenant AND l.outlet_id=@outlet FOR UPDATE OF l
                """))
            await using(var rd=await read.ExecuteReaderAsync(ct)) {
                if(!await rd.ReadAsync(ct)) return new(409,"Table scope conflict.");
                status=rd.GetString(0); current=rd.GetInt64(1); active=rd.GetBoolean(2);
            }
            var next=LiveDiningRules.Next(status,action,active);
            if(current!=version || next is null) return new(409,"Table changed or transition is invalid. Refresh and retry.");
            if(action==LiveTableAction.Open) {
                await using var insert=Sql("INSERT INTO public.dining_sessions(tenant_id,outlet_id,table_id,guest_count,opened_by) VALUES(@tenant,@outlet,@table,@guests,@actor)");
                insert.Parameters.AddWithValue("guests",guests!.Value); await insert.ExecuteNonQueryAsync(ct);
            } else if(action==LiveTableAction.Close) {
                await using var close=Sql("UPDATE public.dining_sessions SET closed_at=now(),closed_by=@actor WHERE table_id=@table AND tenant_id=@tenant AND outlet_id=@outlet AND closed_at IS NULL");
                if(await close.ExecuteNonQueryAsync(ct)!=1) return new(409,"Session conflict.");
            }
            await using var update=Sql("UPDATE public.live_dining_tables SET status=@next,version=version+1,updated_at=now() WHERE table_id=@table AND tenant_id=@tenant AND outlet_id=@outlet AND version=@version");
            update.Parameters.AddWithValue("next",next); update.Parameters.AddWithValue("version",version);
            if(await update.ExecuteNonQueryAsync(ct)!=1) return new(409,"Version conflict.");
            await tx.CommitAsync(ct); return new(204);
        } catch(PostgresException e) when(e.SqlState==PostgresErrorCodes.UndefinedTable) { throw new LiveDiningUnavailableException(); }
          catch(PostgresException e) when(e.SqlState==PostgresErrorCodes.UniqueViolation) { return new(409,"Concurrent session conflict."); }
    }
}
