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
                LEFT JOIN public.dining_session_table_assignments x ON x.table_id=l.table_id AND x.tenant_id=@tenant AND x.outlet_id=@outlet AND x.released_at IS NULL
                LEFT JOIN public.dining_sessions s ON s.id=x.session_id AND s.tenant_id=@tenant AND s.outlet_id=@outlet AND s.closed_at IS NULL
                WHERE d.outlet_id=@outlet ORDER BY a.name,d.label
                """,tenant,outlet,actor);
            var rows=new List<LiveTableDto>();
            await using(var rd=await cmd.ExecuteReaderAsync(ct)) while(await rd.ReadAsync(ct))
                rows.Add(new(rd.GetGuid(0),rd.GetGuid(1),rd.GetString(2),rd.GetString(3),rd.GetInt32(4),rd.GetString(5),rd.GetInt64(6),rd.IsDBNull(7)?null:rd.GetGuid(7),rd.IsDBNull(8)?null:rd.GetInt32(8)));
            await tx.CommitAsync(ct); return rows;
        } catch(PostgresException e) when(e.SqlState==PostgresErrorCodes.UndefinedTable) { throw new LiveDiningUnavailableException(); }
    }
    // Serialize operational writers per outlet until group-aware locking is introduced.
    private static async Task LockOutlet(NpgsqlConnection c,NpgsqlTransaction tx,Guid tenant,Guid outlet,Guid actor,CancellationToken ct)
    {
        await using var cmd=Command(c,tx,"SELECT pg_advisory_xact_lock(hashtextextended(@outlet::text, 0))",tenant,outlet,actor);
        await cmd.ExecuteNonQueryAsync(ct);
    }
    public async Task<LiveTableResult> ChangeAsync(Guid tenant,Guid outlet,Guid actor,Guid table,LiveTableAction action,long version,int? guests,CancellationToken ct)
    {
        if(version<0 || (action==LiveTableAction.Open && (guests is null or <1 or >99))) return new(400,"Invalid version or guest count.");
        try {
            await using var c=Connection(); await c.OpenAsync(ct); await using var tx=await c.BeginTransactionAsync(ct);
            await Authorize(c,tx,tenant,outlet,actor,ct);
            await LockOutlet(c,tx,tenant,outlet,actor,ct);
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
                SELECT l.status,l.version,EXISTS(SELECT 1 FROM public.dining_session_table_assignments x WHERE x.table_id=l.table_id AND x.tenant_id=@tenant AND x.outlet_id=@outlet AND x.released_at IS NULL)
                FROM public.live_dining_tables l WHERE l.table_id=@table AND l.tenant_id=@tenant AND l.outlet_id=@outlet FOR UPDATE OF l
                """))
            await using(var rd=await read.ExecuteReaderAsync(ct)) {
                if(!await rd.ReadAsync(ct)) return new(409,"Table scope conflict.");
                status=rd.GetString(0); current=rd.GetInt64(1); active=rd.GetBoolean(2);
            }
            var next=LiveDiningRules.Next(status,action,active);
            if(current!=version || next is null) return new(409,"Table changed or transition is invalid. Refresh and retry.");
            if(action==LiveTableAction.Open) {
                await using var insert=Sql("INSERT INTO public.dining_sessions(tenant_id,outlet_id,table_id,guest_count,opened_by) VALUES(@tenant,@outlet,@table,@guests,@actor) RETURNING id");
                insert.Parameters.AddWithValue("guests",guests!.Value);
                var session=(Guid)(await insert.ExecuteScalarAsync(ct))!;
                await using var assign=Sql("INSERT INTO public.dining_session_table_assignments(session_id,table_id,tenant_id,outlet_id,assigned_by) VALUES(@session,@table,@tenant,@outlet,@actor)");
                assign.Parameters.AddWithValue("session",session); await assign.ExecuteNonQueryAsync(ct);
            } else if(action==LiveTableAction.Close) {
                await using var close=Sql("UPDATE public.dining_sessions SET closed_at=now(),closed_by=@actor WHERE id=(SELECT session_id FROM public.dining_session_table_assignments WHERE table_id=@table AND tenant_id=@tenant AND outlet_id=@outlet AND released_at IS NULL) AND tenant_id=@tenant AND outlet_id=@outlet AND closed_at IS NULL AND (SELECT count(*) FROM public.dining_session_table_assignments WHERE session_id=dining_sessions.id AND released_at IS NULL)=1");
                if(await close.ExecuteNonQueryAsync(ct)!=1) return new(409,"Session conflict or multiple assigned tables.");
                await using var release=Sql("UPDATE public.dining_session_table_assignments SET released_at=now(),released_by=@actor WHERE table_id=@table AND tenant_id=@tenant AND outlet_id=@outlet AND released_at IS NULL");
                if(await release.ExecuteNonQueryAsync(ct)!=1) return new(409,"Assignment conflict.");
            }
            await using var update=Sql("UPDATE public.live_dining_tables SET status=@next,version=version+1,updated_at=now() WHERE table_id=@table AND tenant_id=@tenant AND outlet_id=@outlet AND version=@version");
            update.Parameters.AddWithValue("next",next); update.Parameters.AddWithValue("version",version);
            if(await update.ExecuteNonQueryAsync(ct)!=1) return new(409,"Version conflict.");
            await tx.CommitAsync(ct); return new(204);
        } catch(PostgresException e) when(e.SqlState==PostgresErrorCodes.UndefinedTable) { throw new LiveDiningUnavailableException(); }
          catch(PostgresException e) when(e.SqlState==PostgresErrorCodes.UniqueViolation) { return new(409,"Concurrent session conflict."); }
    }
    public async Task<LiveTableResult> TransferAsync(Guid tenant,Guid outlet,Guid actor,Guid source,Guid destination,long sourceVersion,long destinationVersion,CancellationToken ct)
    {
        if(source==Guid.Empty || destination==Guid.Empty || source==destination || sourceVersion<0 || destinationVersion<0) return new(400,"Invalid tables or versions.");
        try {
            await using var c=Connection(); await c.OpenAsync(ct); await using var tx=await c.BeginTransactionAsync(ct);
            await Authorize(c,tx,tenant,outlet,actor,ct);
            await LockOutlet(c,tx,tenant,outlet,actor,ct);
            NpgsqlCommand Sql(string sql) {
                var cmd=Command(c,tx,sql,tenant,outlet,actor,source);
                cmd.Parameters.AddWithValue("destination",destination);
                cmd.Parameters.AddWithValue("sv",sourceVersion); cmd.Parameters.AddWithValue("dv",destinationVersion);
                return cmd;
            }
            var seats=new Dictionary<Guid,int>();
            await using(var cmd=Sql("SELECT d.id,d.seats FROM public.dining_tables d JOIN public.dining_areas a ON a.id=d.area_id AND a.outlet_id=d.outlet_id WHERE d.outlet_id=@outlet AND d.id IN (@table,@destination) ORDER BY d.id FOR UPDATE OF d"))
            await using(var rd=await cmd.ExecuteReaderAsync(ct)) while(await rd.ReadAsync(ct)) seats.Add(rd.GetGuid(0),rd.GetInt32(1));
            if(seats.Count!=2) return new(404,"Table not found.");
            await using(var init=Sql("INSERT INTO public.live_dining_tables(table_id,tenant_id,outlet_id) VALUES(@destination,@tenant,@outlet) ON CONFLICT(table_id) DO NOTHING")) await init.ExecuteNonQueryAsync(ct);
            Guid session; int guests;
            await using(var cmd=Sql("""
                SELECT s.id,s.guest_count FROM public.live_dining_tables l
                JOIN public.dining_session_table_assignments x ON x.table_id=l.table_id AND x.tenant_id=l.tenant_id AND x.outlet_id=l.outlet_id AND x.released_at IS NULL
                JOIN public.dining_sessions s ON s.id=x.session_id AND s.tenant_id=x.tenant_id AND s.outlet_id=x.outlet_id AND s.closed_at IS NULL
                JOIN public.live_dining_tables d ON d.table_id=@destination AND d.tenant_id=@tenant AND d.outlet_id=@outlet
                WHERE l.table_id=@table AND l.tenant_id=@tenant AND l.outlet_id=@outlet AND l.status='occupied' AND l.version=@sv
                AND d.status='available' AND d.version=@dv
                AND NOT EXISTS(SELECT 1 FROM public.dining_session_table_assignments WHERE table_id=d.table_id AND released_at IS NULL)
                AND (SELECT count(*) FROM public.dining_session_table_assignments WHERE session_id=s.id AND released_at IS NULL)=1
                FOR UPDATE OF l,d,s,x
                """))
            await using(var rd=await cmd.ExecuteReaderAsync(ct)){
                if(!await rd.ReadAsync(ct)) return new(409,"Table or session changed; refresh and retry.");
                session=rd.GetGuid(0); guests=rd.GetInt32(1);
            }
            if(guests>seats[destination]) return new(400,"Destination capacity is insufficient.");
            await using(var release=Sql("UPDATE public.dining_session_table_assignments SET released_at=now(),released_by=@actor WHERE table_id=@table AND tenant_id=@tenant AND outlet_id=@outlet AND released_at IS NULL"))
                if(await release.ExecuteNonQueryAsync(ct)!=1) return new(409,"Assignment conflict.");
            await using(var assign=Sql("INSERT INTO public.dining_session_table_assignments(session_id,table_id,tenant_id,outlet_id,assigned_by) VALUES(@session,@destination,@tenant,@outlet,@actor)")){
                assign.Parameters.AddWithValue("session",session); await assign.ExecuteNonQueryAsync(ct);
            }
            await using(var update=Sql("UPDATE public.live_dining_tables SET status=CASE WHEN table_id=@table THEN 'cleaning' ELSE 'occupied' END,version=version+1,updated_at=now() WHERE tenant_id=@tenant AND outlet_id=@outlet AND ((table_id=@table AND version=@sv) OR (table_id=@destination AND version=@dv))"))
                if(await update.ExecuteNonQueryAsync(ct)!=2) return new(409,"Version conflict.");
            await tx.CommitAsync(ct); return new(204);
        } catch(PostgresException e) when(e.SqlState==PostgresErrorCodes.UndefinedTable) { throw new LiveDiningUnavailableException(); }
          catch(PostgresException e) when(e.SqlState==PostgresErrorCodes.UniqueViolation || e.SqlState==PostgresErrorCodes.DeadlockDetected || e.SqlState==PostgresErrorCodes.SerializationFailure) { return new(409,"Concurrent session conflict."); }
    }
}
