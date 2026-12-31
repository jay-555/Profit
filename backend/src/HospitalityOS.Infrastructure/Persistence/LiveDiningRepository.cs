using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Domain.Constants;
using Microsoft.Extensions.Configuration;
using Npgsql;
using System.Security.Cryptography;
namespace HospitalityOS.Infrastructure.Persistence;
public sealed partial class LiveDiningRepository(IConfiguration configuration) : ILiveDiningRepository
{
    private NpgsqlConnection Connection() => new(configuration.GetConnectionString("DefaultConnection") ?? throw new InvalidOperationException("Missing database connection"));
    /// <summary>
    /// Finds the open session of a table, or opens one (1 guest) when the table is free. Used by the first KOT so the table opens and
    /// the items are sent in one transaction. The caller holds the outlet lock; the table rows are locked here, so two devices
    /// sending to the same free table end up on the same session.
    /// </summary>
    internal static async Task<(Guid Session,string? Code,string? Error)> EnsureTableSessionAsync(NpgsqlConnection c,NpgsqlTransaction tx,
        Guid tenant,Guid outlet,Guid actor,Guid table,bool consolidated,CancellationToken ct)
    {
        await using(var lockTable=Command(c,tx,"SELECT d.seats FROM public.dining_tables d JOIN public.dining_areas a ON a.id=d.area_id AND a.outlet_id=d.outlet_id WHERE d.id=@table AND d.outlet_id=@outlet FOR UPDATE OF d",tenant,outlet,actor,table))
            if(await lockTable.ExecuteScalarAsync(ct) is null) return (default,"table_not_found","Table not found.");
        await using(var init=Command(c,tx,"INSERT INTO public.live_dining_tables(table_id,tenant_id,outlet_id) VALUES(@table,@tenant,@outlet) ON CONFLICT(table_id) DO NOTHING",tenant,outlet,actor,table))
            await init.ExecuteNonQueryAsync(ct);
        string status; Guid? current;
        await using(var read=Command(c,tx,"""
            SELECT l.status,
                   (SELECT x.session_id FROM public.dining_session_table_assignments x
                     WHERE x.table_id=l.table_id AND x.tenant_id=@tenant AND x.outlet_id=@outlet AND x.released_at IS NULL LIMIT 1)
            FROM public.live_dining_tables l WHERE l.table_id=@table AND l.tenant_id=@tenant AND l.outlet_id=@outlet FOR UPDATE OF l
            """,tenant,outlet,actor,table))
        await using(var rd=await read.ExecuteReaderAsync(ct)){
            if(!await rd.ReadAsync(ct)) return (default,"table_not_found","Table not found.");
            status=rd.GetString(0); current=rd.IsDBNull(1)?null:rd.GetGuid(1);
        }
        if(current is { } existing) return (existing,null,null);
        if(status!="available") return (default,"table_unavailable","This table is not free. Mark it ready first.");
        // Older data can leave an open session on a table the floor shows as free (its seat assignment was released).
        // A session that holds orders is taken back so nothing is lost; an empty one is closed so the table can open cleanly.
        Guid? orphan; bool orphanHasOrders;
        await using(var find=Command(c,tx,"""
            SELECT s.id,EXISTS(SELECT 1 FROM public.restaurant_orders o WHERE o.session_id=s.id AND o.status<>'cancelled')
            FROM public.dining_sessions s
            WHERE s.table_id=@table AND s.tenant_id=@tenant AND s.outlet_id=@outlet AND s.closed_at IS NULL AND s.service_mode='dine_in'
            ORDER BY s.opened_at LIMIT 1 FOR UPDATE OF s
            """,tenant,outlet,actor,table))
        await using(var rd=await find.ExecuteReaderAsync(ct)){
            orphan=null;orphanHasOrders=false;
            if(await rd.ReadAsync(ct)){orphan=rd.GetGuid(0);orphanHasOrders=rd.GetBoolean(1);}
        }
        if(orphan is { } stale){
            if(orphanHasOrders){
                await using(var assign=Command(c,tx,"INSERT INTO public.dining_session_table_assignments(session_id,table_id,tenant_id,outlet_id,assigned_by) VALUES(@session,@table,@tenant,@outlet,@actor)",tenant,outlet,actor,table)){
                    assign.Parameters.AddWithValue("session",stale); await assign.ExecuteNonQueryAsync(ct);
                }
                await using(var occupy=Command(c,tx,"UPDATE public.live_dining_tables SET status='occupied',version=version+1,updated_at=now() WHERE table_id=@table AND tenant_id=@tenant AND outlet_id=@outlet",tenant,outlet,actor,table))
                    await occupy.ExecuteNonQueryAsync(ct);
                return (stale,null,null);
            }
            await using var close=Command(c,tx,"UPDATE public.dining_sessions SET closed_at=now(),closed_by=@actor WHERE id=@session AND tenant_id=@tenant AND outlet_id=@outlet AND closed_at IS NULL",tenant,outlet,actor,table);
            close.Parameters.AddWithValue("session",stale); await close.ExecuteNonQueryAsync(ct);
        }
        await using var insert=Command(c,tx,consolidated
            ? "INSERT INTO public.dining_sessions(tenant_id,outlet_id,table_id,guest_count,opened_by,billing_mode) VALUES(@tenant,@outlet,@table,1,@actor,'session') RETURNING id"
            : "INSERT INTO public.dining_sessions(tenant_id,outlet_id,table_id,guest_count,opened_by) VALUES(@tenant,@outlet,@table,1,@actor) RETURNING id",tenant,outlet,actor,table);
        var session=(Guid)(await insert.ExecuteScalarAsync(ct))!;
        await using(var assign=Command(c,tx,"INSERT INTO public.dining_session_table_assignments(session_id,table_id,tenant_id,outlet_id,assigned_by) VALUES(@session,@table,@tenant,@outlet,@actor)",tenant,outlet,actor,table)){
            assign.Parameters.AddWithValue("session",session); await assign.ExecuteNonQueryAsync(ct);
        }
        await using(var update=Command(c,tx,"UPDATE public.live_dining_tables SET status='occupied',version=version+1,updated_at=now() WHERE table_id=@table AND tenant_id=@tenant AND outlet_id=@outlet",tenant,outlet,actor,table))
            if(await update.ExecuteNonQueryAsync(ct)!=1) return (default,"round_conflict","The table changed while opening. Send again.");
        return (session,null,null);
    }

    /// <summary>True when new orders for this outlet open in one-bill (session) billing mode.</summary>
    internal static bool TableBillOpening(IConfiguration configuration,Guid tenant,Guid outlet) =>
        HospitalityOS.Application.Billing.TableBillPolicy.OneBill(key => configuration[key],tenant,outlet);
    private bool TableBillOpening(Guid tenant,Guid outlet) => TableBillOpening(configuration,tenant,outlet);

    private static NpgsqlCommand Command(NpgsqlConnection c, NpgsqlTransaction tx, string sql, Guid tenant, Guid outlet, Guid actor, Guid table = default)
    {
        var cmd = new NpgsqlCommand(sql,c,tx);
        cmd.Parameters.AddWithValue("tenant",tenant); cmd.Parameters.AddWithValue("outlet",outlet);
        cmd.Parameters.AddWithValue("actor",actor); cmd.Parameters.AddWithValue("table",table);
        return cmd;
    }
    public static bool OutletScopedPermissionsMissing(PostgresException exception) =>
        exception.SqlState == PostgresErrorCodes.UndefinedFunction
        && exception.MessageText.Contains("effective_permissions", StringComparison.Ordinal);

    internal static Task Authorize(NpgsqlConnection c,NpgsqlTransaction tx,Guid tenant,Guid outlet,Guid actor,string permission,CancellationToken ct)
        => AuthorizeAll(c,tx,tenant,outlet,actor,[permission],ct);

    // Databases (by connection string) where the outlet-scoped permission function has answered. There the tenant guard and the
    // permission check go out as one batch: one round trip instead of four. Older databases keep the savepoint fallback below.
    private static readonly System.Collections.Concurrent.ConcurrentDictionary<string,bool> outletPermissionsAvailable=new();

    /// <summary>Checks that the actor holds every one of <paramref name="permissions"/> in this outlet.</summary>
    internal static async Task AuthorizeAll(NpgsqlConnection c,NpgsqlTransaction tx,Guid tenant,Guid outlet,Guid actor,string[] permissions,CancellationToken ct)
    {
        if (permissions.Length == 0 || permissions.Any(p => !Permissions.All.Contains(p))) throw new LiveDiningAccessException();
        // Role/override/assignment mutations through the application lock the tenant
        // exclusively. Acquire the shared tenant lock BEFORE evaluating permissions,
        // so a READ COMMITTED request queued behind revocation sees the new grants.
        // A batch runs its statements in order, each with its own snapshot, so this still holds when they share a round trip.
        const string guardSql = "SELECT id FROM public.tenants WHERE id=@tenant AND is_active FOR SHARE";
        const string membershipPermissions = "hospitality_private.effective_permissions(m.id)";
        const string outletPermissions = "hospitality_private.effective_permissions(m.id, o.id)";
        if (outletPermissionsAvailable.ContainsKey(c.ConnectionString))
        {
            await using var batch = new NpgsqlBatch(c, tx);
            var guard = new NpgsqlBatchCommand(guardSql);
            guard.Parameters.AddWithValue("tenant", tenant);
            batch.BatchCommands.Add(guard);
            var check = new NpgsqlBatchCommand(PermissionSql(outletPermissions));
            AddPermissionParameters(check.Parameters);
            batch.BatchCommands.Add(check);
            await using var rd = await batch.ExecuteReaderAsync(ct);
            if (!await rd.ReadAsync(ct)) throw new LiveDiningAccessException();
            if (!await rd.NextResultAsync(ct) || !await rd.ReadAsync(ct)) throw new LiveDiningAccessException();
            return;
        }

        await using(var guard=Command(c,tx,guardSql,tenant,outlet,actor))
            if(await guard.ExecuteScalarAsync(ct) is null) throw new LiveDiningAccessException();
        await tx.SaveAsync("live_perm", ct);
        try
        {
            if (!await HasPermission(outletPermissions)) throw new LiveDiningAccessException();
            await tx.ReleaseAsync("live_perm", ct);
            outletPermissionsAvailable.TryAdd(c.ConnectionString, true);
        }
        catch (PostgresException ex) when (OutletScopedPermissionsMissing(ex))
        {
            // Databases that predate outlet-scoped roles only have the membership function.
            await tx.RollbackAsync("live_perm", ct);
            if (!await HasPermission(membershipPermissions)) throw new LiveDiningAccessException();
        }

        async Task<bool> HasPermission(string permissionsCall)
        {
            await using var cmd = new NpgsqlCommand(PermissionSql(permissionsCall), c, tx);
            AddPermissionParameters(cmd.Parameters);
            return await cmd.ExecuteScalarAsync(ct) is not null;
        }

        void AddPermissionParameters(NpgsqlParameterCollection parameters)
        {
            parameters.AddWithValue("tenant", tenant);
            parameters.AddWithValue("outlet", outlet);
            parameters.AddWithValue("actor", actor);
            parameters.AddWithValue("permissions", permissions);
        }

        static string PermissionSql(string permissionsCall) => $"""
            SELECT 1 FROM public.tenants t JOIN public.outlets o ON o.tenant_id=t.id
            JOIN public.tenant_members m ON m.tenant_id=t.id
            JOIN public.tenant_roles r ON r.id=m.role_id AND r.tenant_id=m.tenant_id
            WHERE t.id=@tenant AND t.is_active AND o.id=@outlet AND o.is_active
              AND m.user_id=@actor AND m.is_active
              AND @permissions <@ {permissionsCall}
              AND (m.role='owner' OR EXISTS (
                  SELECT 1 FROM public.staff_outlet_assignments a
                  WHERE a.tenant_id=t.id AND a.member_id=m.id AND a.outlet_id=o.id
              ))
            FOR SHARE OF o,m,r
            """;
    }
    public async Task<IReadOnlyList<LiveTableDto>> ReadAsync(Guid tenant,Guid outlet,Guid actor,CancellationToken ct)
    {
        try {
            await using var c=Connection(); await c.OpenAsync(ct); await using var tx=await c.BeginTransactionAsync(ct);
            await Authorize(c,tx,tenant,outlet,actor,Permissions.TablesRead,ct);
            await using var cmd=Command(c,tx,"""
                SELECT d.id,a.id,a.name,d.label,d.seats,coalesce(l.status,'available'),coalesce(l.version,0),s.id,s.guest_count,
                       NULLIF(to_jsonb(s)->>'waiter_member_id','')::uuid,
                       CASE WHEN NULLIF(to_jsonb(s)->>'waiter_member_id','') IS NULL THEN NULL
                            ELSE (SELECT COALESCE(NULLIF(btrim(pr.full_name),''), NULLIF(btrim(pr.email),''), initcap(replace(m.role,'_',' ')))
                                  FROM public.tenant_members m LEFT JOIN public.profiles pr ON pr.id=m.user_id
                                  WHERE m.id=NULLIF(to_jsonb(s)->>'waiter_member_id','')::uuid AND m.tenant_id=@tenant) END
                FROM public.dining_tables d JOIN public.dining_areas a ON a.id=d.area_id AND a.outlet_id=d.outlet_id
                LEFT JOIN public.live_dining_tables l ON l.table_id=d.id AND l.tenant_id=@tenant AND l.outlet_id=@outlet
                LEFT JOIN public.dining_session_table_assignments x ON x.table_id=l.table_id AND x.tenant_id=@tenant AND x.outlet_id=@outlet AND x.released_at IS NULL
                LEFT JOIN public.dining_sessions s ON s.id=x.session_id AND s.tenant_id=@tenant AND s.outlet_id=@outlet AND s.closed_at IS NULL
                WHERE d.outlet_id=@outlet ORDER BY a.name,
                    -- T2 comes before T10: the words first, then the number, then the label itself.
                    lower(regexp_replace(d.label,'[0-9].*$','')),substring(d.label FROM '[0-9]+')::numeric NULLS FIRST,d.label
                """,tenant,outlet,actor);
            var rows=new List<LiveTableDto>();
            var orderSeatingEnabled = OrderSeatingEnabled(tenant, outlet);
            await using(var rd=await cmd.ExecuteReaderAsync(ct)) while(await rd.ReadAsync(ct))
                rows.Add(new(rd.GetGuid(0),rd.GetGuid(1),rd.GetString(2),rd.GetString(3),rd.GetInt32(4),rd.GetString(5),rd.GetInt64(6),rd.IsDBNull(7)?null:rd.GetGuid(7),rd.IsDBNull(8)?null:rd.GetInt32(8),orderSeatingEnabled,rd.IsDBNull(9)?null:rd.GetGuid(9),rd.IsDBNull(10)?null:rd.GetString(10)));
            await tx.CommitAsync(ct); return rows;
        } catch(PostgresException e) when(e.SqlState==PostgresErrorCodes.UndefinedTable) { throw new LiveDiningUnavailableException(); }
    }
    // Serialize operational writers per outlet until group-aware locking is introduced.
    internal static async Task LockOutlet(NpgsqlConnection c,NpgsqlTransaction tx,Guid tenant,Guid outlet,Guid actor,CancellationToken ct)
    {
        await using var cmd=Command(c,tx,"SELECT pg_advisory_xact_lock(hashtextextended(@outlet::text, 0))",tenant,outlet,actor);
        await cmd.ExecuteNonQueryAsync(ct);
    }
    public Task<LiveTableResult> ChangeAsync(Guid tenant,Guid outlet,Guid actor,Guid table,LiveTableAction action,long version,int? guests,CancellationToken ct,DiningCustomerInput? customer = null,Guid? waiterMemberId = null)
        => ChangeCoreAsync(tenant,outlet,actor,table,action,version,guests,ct,customer,false,waiterMemberId:waiterMemberId);

    public Task<LiveTableResult> OpenOrderSessionAsync(Guid tenant, Guid outlet, Guid actor, Guid table, long version, int guests, DiningCustomerInput? customer, Guid operationId, CancellationToken ct)
        => ChangeCoreAsync(tenant, outlet, actor, table, LiveTableAction.Open, version, guests, ct, customer, false, operationId);

    public Task<LiveTableResult> OpenScopedSessionAsync(Guid tenant,Guid outlet,Guid actor,Guid table,long version,int? guests,DiningCustomerInput? customer,CancellationToken ct,Guid? operationId = null)
    {
        // No role grant or active permission exists yet; fail closed even on direct repository calls.
        if (!Permissions.All.Contains(Permissions.DiningOpenSession) || !Permissions.All.Contains(Permissions.DiningCustomerAttach))
            throw new LiveDiningAccessException();
        return ChangeCoreAsync(tenant,outlet,actor,table,LiveTableAction.Open,version,guests,ct,customer,true,operationId);
    }

    private async Task<LiveTableResult> ChangeCoreAsync(Guid tenant,Guid outlet,Guid actor,Guid table,LiveTableAction action,long version,int? guests,CancellationToken ct,DiningCustomerInput? customer,bool scopedOpen,Guid? operationId = null,Guid? waiterMemberId = null)
    {
        var deskOpening = !scopedOpen && operationId.HasValue;
        var writesReceipt = scopedOpen || deskOpening;
        if (scopedOpen && (action != LiveTableAction.Open || customer is null || table == Guid.Empty || operationId is null || operationId == Guid.Empty))
            return new(400,"Scoped opening requires an operation ID, table and customer phone.");
        if (deskOpening && (operationId == Guid.Empty || table == Guid.Empty))
            return new(400, "A valid operation ID and table are required.");
        if (customer is not null)
        {
            if (action != LiveTableAction.Open || DiningCustomerRules.Normalize(customer) is not { } normalized)
                return new(400, "Enter a valid customer phone number and optional name.");
            customer = normalized;
        }
        if(action==LiveTableAction.Close) return await GroupChange(tenant,outlet,actor,table,null,version,null,"close",ct);
        if(version<0 || (writesReceipt && version==long.MaxValue) || (action==LiveTableAction.Open && (guests is null or <1 or >99))) return new(400,"Invalid version or guest count.");
        try {
            await using var c=Connection(); await c.OpenAsync(ct); await using var tx=await c.BeginTransactionAsync(ct);
            if (scopedOpen)
            {
                await AuthorizeAll(c,tx,tenant,outlet,actor,[Permissions.TablesRead,Permissions.DiningOpenSession,Permissions.DiningCustomerAttach],ct);
            }
            else
            {
                await Authorize(c,tx,tenant,outlet,actor,Permissions.TablesManage,ct);
                if (deskOpening)
                {
                    await Authorize(c,tx,tenant,outlet,actor,Permissions.TablesRead,ct);
                    await Authorize(c,tx,tenant,outlet,actor,Permissions.OrdersRead,ct);
                    await Authorize(c,tx,tenant,outlet,actor,Permissions.MenuRead,ct);
                }
                if (customer is not null)
                    await Authorize(c,tx,tenant,outlet,actor,Permissions.GuestsManage,ct);
            }
            await LockOutlet(c,tx,tenant,outlet,actor,ct);
            NpgsqlCommand Sql(string sql)=>Command(c,tx,sql,tenant,outlet,actor,table);
            byte[]? fingerprint = null;
            if (writesReceipt)
            {
                byte[] key;
                try { key = Convert.FromBase64String(configuration["WaiterOpening:FingerprintKey"] ?? ""); }
                catch (FormatException) { throw new LiveDiningUnavailableException(); }
                try
                {
                    if (key.Length < 32) throw new LiveDiningUnavailableException();
                    fingerprint = deskOpening
                        ? OpeningRequestFingerprint.ComputeDeskOpening(key,tenant,outlet,actor,operationId!.Value,table,version,guests!.Value,customer)
                        : OpeningRequestFingerprint.Compute(key,tenant,outlet,actor,operationId!.Value,table,version,guests!.Value,customer!);
                }
                finally { CryptographicOperations.ZeroMemory(key); }
                // Replay lookup must occur after current authorization and outlet lock,
                // but before capacity, availability and version checks. Historical receipts
                // remain valid even if the session has since closed or moved.
                LiveTableResult? replayResult = null;
                await using(var replay=Sql("""
                    SELECT table_id,session_id,expected_version,request_fingerprint
                    FROM public.waiter_opening_operations
                    WHERE tenant_id=@tenant AND outlet_id=@outlet AND actor_id=@actor AND operation_id=@operation
                    """))
                {
                    replay.Parameters.AddWithValue("operation",operationId!.Value);
                    await using var reader=await replay.ExecuteReaderAsync(ct);
                    if(await reader.ReadAsync(ct))
                        replayResult=OpeningReceiptReplay.Resolve(operationId.Value,table,version,fingerprint!,
                            reader.GetGuid(0),reader.GetGuid(1),reader.GetInt64(2),reader.GetFieldValue<byte[]>(3));
                }
                if (replayResult is not null)
                {
                    if (replayResult.StatusCode == 200) await tx.CommitAsync(ct);
                    return replayResult;
                }
            }
            if (deskOpening && !OrderSeatingEnabled(tenant, outlet))
                return new(503, "Consolidated order seating is unavailable for this outlet.");
            ScopedOpeningReceipt? receipt = null;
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
                // Tables open in session billing mode (one bill for the whole table) when the desk seats the table,
                // when the outlet turns on the table bill, or when a waiter opens through the scoped path with session
                // opening enabled. A table's mode never changes later.
                var consolidated = deskOpening
                    || (scopedOpen && IsEnabled($"Billing:Policies:{tenant:D}:{outlet:D}:SessionOpeningEnabled"))
                    || TableBillOpening(tenant, outlet);
                await using var insert=Sql(consolidated
                    ? "INSERT INTO public.dining_sessions(tenant_id,outlet_id,table_id,guest_count,opened_by,billing_mode) VALUES(@tenant,@outlet,@table,@guests,@actor,'session') RETURNING id"
                    : "INSERT INTO public.dining_sessions(tenant_id,outlet_id,table_id,guest_count,opened_by) VALUES(@tenant,@outlet,@table,@guests,@actor) RETURNING id");
                insert.Parameters.AddWithValue("guests",guests!.Value);
                var session=(Guid)(await insert.ExecuteScalarAsync(ct))!;
                if (waiterMemberId is { } waiter)
                {
                    if (!await WaiterAssignmentSql.AllowedAsync(c, tx, tenant, outlet, waiter, ct))
                        return new(400, "Choose a waiter or captain who works at this outlet.");
                    await using var assignWaiter=Sql("UPDATE public.dining_sessions SET waiter_member_id=@waiter WHERE id=@session AND tenant_id=@tenant AND outlet_id=@outlet");
                    assignWaiter.Parameters.AddWithValue("waiter", waiter);
                    assignWaiter.Parameters.AddWithValue("session", session);
                    if (await assignWaiter.ExecuteNonQueryAsync(ct) != 1) return new(409, "The table changed while opening. Try again.");
                }
                if (customer is not null && !await LinkCustomerAsync(c, tx, tenant, outlet, actor, session, customer, ct))
                    return new(409,"Customer link conflict.");
                await using var assign=Sql("INSERT INTO public.dining_session_table_assignments(session_id,table_id,tenant_id,outlet_id,assigned_by) VALUES(@session,@table,@tenant,@outlet,@actor)");
                assign.Parameters.AddWithValue("session",session); await assign.ExecuteNonQueryAsync(ct);
                if (writesReceipt)
                {
                    await using var record=Sql("""
                        INSERT INTO public.waiter_opening_operations(operation_id,tenant_id,outlet_id,actor_id,table_id,session_id,expected_version,request_fingerprint)
                        VALUES(@operation,@tenant,@outlet,@actor,@table,@session,@version,@fingerprint)
                        """);
                    record.Parameters.AddWithValue("operation",operationId!.Value);
                    record.Parameters.AddWithValue("session",session);
                    record.Parameters.AddWithValue("version",version);
                    record.Parameters.AddWithValue("fingerprint",fingerprint!);
                    if(await record.ExecuteNonQueryAsync(ct)!=1) return new(409,"Opening receipt conflict.");
                    receipt=new(operationId.Value,table,session,checked(version+1));
                }
            }
            await using var update=Sql("UPDATE public.live_dining_tables SET status=@next,version=version+1,updated_at=now() WHERE table_id=@table AND tenant_id=@tenant AND outlet_id=@outlet AND version=@version");
            update.Parameters.AddWithValue("next",next); update.Parameters.AddWithValue("version",version);
            if(await update.ExecuteNonQueryAsync(ct)!=1) return new(409,"Version conflict.");
            await tx.CommitAsync(ct); return receipt is null ? new(204) : new(200,Receipt:receipt);
        } catch(PostgresException e) when(e.SqlState==PostgresErrorCodes.UndefinedTable) { throw new LiveDiningUnavailableException(); }
          catch(PostgresException e) when(e.SqlState==PostgresErrorCodes.UniqueViolation || e.SqlState==PostgresErrorCodes.DeadlockDetected || e.SqlState==PostgresErrorCodes.SerializationFailure) { return new(409,"Concurrent visit conflict."); }
    }

    private bool IsEnabled(string key) => string.Equals(configuration[key], "true", StringComparison.OrdinalIgnoreCase);

    private bool OrderSeatingEnabled(Guid tenant, Guid outlet) =>
        IsEnabled("Dining:OrderSeatingEnabled") &&
        IsEnabled($"Billing:Policies:{tenant:D}:{outlet:D}:SessionOpeningEnabled") &&
        new[] { "Orders:Enabled", "Kot:Enabled", "Billing:Enabled", "Billing:SessionEstimatesEnabled", "Billing:SessionRequestsEnabled",
            "Billing:SessionCheckoutEnabled", "Billing:PaymentsEnabled", "Billing:SettlementEnabled", "Billing:SessionSettlementEnabled" }.All(IsEnabled);
    public Task<LiveTableResult> TransferAsync(Guid tenant,Guid outlet,Guid actor,Guid source,Guid destination,long sourceVersion,long destinationVersion,CancellationToken ct)
        => GroupChange(tenant,outlet,actor,source,destination,sourceVersion,destinationVersion,"transfer",ct);
    public Task<LiveTableResult> MergeAsync(Guid tenant,Guid outlet,Guid actor,Guid source,Guid destination,long sourceVersion,long destinationVersion,CancellationToken ct)
        => GroupChange(tenant,outlet,actor,source,destination,sourceVersion,destinationVersion,"merge",ct);
    public Task<LiveTableResult> ReleaseAsync(Guid tenant,Guid outlet,Guid actor,Guid table,long version,CancellationToken ct)
        => GroupChange(tenant,outlet,actor,table,null,version,null,"release",ct);

    private async Task<LiveTableResult> GroupChange(Guid tenant,Guid outlet,Guid actor,Guid source,Guid? destination,long version,long? destinationVersion,string action,CancellationToken ct)
    {
        if(source==Guid.Empty || version<0 || (destination.HasValue && (destination==Guid.Empty || destination==source || destinationVersion is null or <0))) return new(400,"Invalid tables or versions.");
        try {
            await using var c=Connection(); await c.OpenAsync(ct); await using var tx=await c.BeginTransactionAsync(ct);
            await Authorize(c,tx,tenant,outlet,actor,Permissions.TablesManage,ct);
            await LockOutlet(c,tx,tenant,outlet,actor,ct);
            NpgsqlCommand Sql(string sql) {
                var cmd=Command(c,tx,sql,tenant,outlet,actor,source);
                cmd.Parameters.AddWithValue("destination",destination??Guid.Empty);
                return cmd;
            }
            Guid session; int guests;
            await using(var cmd=Sql("""
                SELECT s.id,s.guest_count FROM public.dining_session_table_assignments x
                JOIN public.dining_sessions s ON s.id=x.session_id AND s.tenant_id=x.tenant_id AND s.outlet_id=x.outlet_id
                WHERE x.table_id=@table AND x.tenant_id=@tenant AND x.outlet_id=@outlet AND x.released_at IS NULL AND s.closed_at IS NULL
                FOR UPDATE OF s
                """))
            await using(var rd=await cmd.ExecuteReaderAsync(ct)){
                if(!await rd.ReadAsync(ct)) return new(409,"No active visit on this table.");
                session=rd.GetGuid(0); guests=rd.GetInt32(1);
            }
            NpgsqlCommand GroupSql(string sql){var cmd=Sql(sql);cmd.Parameters.AddWithValue("session",session);return cmd;}
            var members=new HashSet<Guid>();
            await using(var cmd=GroupSql("SELECT table_id FROM public.dining_session_table_assignments WHERE session_id=@session AND tenant_id=@tenant AND outlet_id=@outlet AND released_at IS NULL FOR UPDATE"))
            await using(var rd=await cmd.ExecuteReaderAsync(ct)) while(await rd.ReadAsync(ct)) members.Add(rd.GetGuid(0));
            if(!members.Contains(source) || (destination.HasValue && members.Contains(destination.Value))) return new(409,"Assignment conflict.");
            var ids=members.Concat(destination.HasValue?new[]{destination.Value}:Array.Empty<Guid>()).ToArray();
            var seats=new Dictionary<Guid,int>();
            await using(var cmd=Sql("SELECT d.id,d.seats FROM public.dining_tables d JOIN public.dining_areas a ON a.id=d.area_id AND a.outlet_id=d.outlet_id WHERE d.outlet_id=@outlet AND d.id=ANY(@ids) ORDER BY d.id FOR UPDATE OF d")){
                cmd.Parameters.AddWithValue("ids",ids);
                await using var rd=await cmd.ExecuteReaderAsync(ct);while(await rd.ReadAsync(ct)) seats.Add(rd.GetGuid(0),rd.GetInt32(1));
            }
            if(seats.Count!=ids.Length) return new(404,"Table not found.");
            if(destination.HasValue){
                await using var init=Sql("INSERT INTO public.live_dining_tables(table_id,tenant_id,outlet_id) VALUES(@destination,@tenant,@outlet) ON CONFLICT(table_id) DO NOTHING");
                await init.ExecuteNonQueryAsync(ct);
            }
            var states=new Dictionary<Guid,(string Status,long Version,bool Assigned)>();
            await using(var cmd=Sql("""
                SELECT l.table_id,l.status,l.version,EXISTS(SELECT 1 FROM public.dining_session_table_assignments x WHERE x.table_id=l.table_id AND x.released_at IS NULL)
                FROM public.live_dining_tables l WHERE l.tenant_id=@tenant AND l.outlet_id=@outlet AND l.table_id=ANY(@ids) ORDER BY l.table_id FOR UPDATE OF l
                """)){
                cmd.Parameters.AddWithValue("ids",ids);
                await using var rd=await cmd.ExecuteReaderAsync(ct);while(await rd.ReadAsync(ct)) states.Add(rd.GetGuid(0),(rd.GetString(1),rd.GetInt64(2),rd.GetBoolean(3)));
            }
            if(states.Count!=ids.Length || members.Any(id=>states[id].Status!="occupied" || !states[id].Assigned) || states[source].Version!=version) return new(409,"Visit or version changed.");
            if(destination is Guid d && (states[d].Status!="available" || states[d].Assigned || states[d].Version!=destinationVersion)) return new(409,"Destination changed.");
            var capacity=members.Sum(id=>(long)seats[id]);
            var remaining=capacity-(action is "release" or "transfer"?seats[source]:0)+(destination.HasValue?seats[destination.Value]:0);
            if(action=="release" && members.Count==1) return new(409,"Cannot release final table; close the visit instead.");
            if(action!="close" && remaining<guests) return new(400,"Remaining capacity is insufficient.");
            if(action=="close"){
                // Before schema activation no order writer can succeed. Once present, fail closed on unresolved orders.
                await using var exists=GroupSql("SELECT to_regclass('public.restaurant_orders') IS NOT NULL");
                if((bool)(await exists.ExecuteScalarAsync(ct))!){
                    await using var unresolved=GroupSql("""
                        SELECT count(*) FILTER (WHERE status='draft'),
                               count(*) FILTER (WHERE status='confirmed'),
                               count(*) FILTER (WHERE status IS NULL OR status NOT IN ('draft','confirmed','cancelled','completed'))
                        FROM public.restaurant_orders WHERE session_id=@session AND tenant_id=@tenant AND outlet_id=@outlet
                        """);
                    await using var counts=await unresolved.ExecuteReaderAsync(ct);
                    await counts.ReadAsync(ct);
                    if(counts.GetInt64(2)>0) return new(409,"Visit contains an unsupported order status.");
                    if(counts.GetInt64(0)>0 || counts.GetInt64(1)>0)
                        return new(409,$"Resolve outstanding orders before closing the visit: {counts.GetInt64(0)} draft, {counts.GetInt64(1)} confirmed.");
                }
                else if(string.Equals(configuration["Orders:Enabled"],"true",StringComparison.OrdinalIgnoreCase))
                    throw new LiveDiningUnavailableException();
                // Earlier dining-only schemas have no billing mode or settlement function.
                await using var mode=GroupSql("SELECT to_jsonb(s)->>'billing_mode' FROM public.dining_sessions s WHERE id=@session AND tenant_id=@tenant AND outlet_id=@outlet");
                if (await mode.ExecuteScalarAsync(ct) is "session")
                {
                    await using var verified=GroupSql("SELECT public.session_ready_to_close(@session)");
                    if (await verified.ExecuteScalarAsync(ct) is not true)
                        return new(409,"Verify payment and settle all rounds before closing the visit.");
                }
                await using var close=GroupSql("UPDATE public.dining_sessions SET closed_at=now(),closed_by=@actor WHERE id=@session AND tenant_id=@tenant AND outlet_id=@outlet AND closed_at IS NULL");
                if(await close.ExecuteNonQueryAsync(ct)!=1) return new(409,"Visit conflict.");
            }
            if(action!="merge"){
                await using var release=GroupSql("UPDATE public.dining_session_table_assignments SET released_at=now(),released_by=@actor WHERE session_id=@session AND tenant_id=@tenant AND outlet_id=@outlet AND released_at IS NULL"+(action=="close"?"":" AND table_id=@table"));
                if(await release.ExecuteNonQueryAsync(ct)!=(action=="close"?members.Count:1)) return new(409,"Assignment conflict.");
            }
            if(destination.HasValue){
                await using var assign=GroupSql("INSERT INTO public.dining_session_table_assignments(session_id,table_id,tenant_id,outlet_id,assigned_by) VALUES(@session,@destination,@tenant,@outlet,@actor)");
                await assign.ExecuteNonQueryAsync(ct);
            }
            // Increment every group member version so stale group views cannot mutate membership.
            foreach(var id in ids){
                // There is no cleaning stage: a table that leaves the visit is free straight away.
                var next=action=="close" || id==source && action is "release" or "transfer"?"available":"occupied";
                await using var update=Sql("UPDATE public.live_dining_tables SET status=@next,version=version+1,updated_at=now() WHERE tenant_id=@tenant AND outlet_id=@outlet AND table_id=@id AND version=@expected");
                update.Parameters.AddWithValue("next",next);update.Parameters.AddWithValue("id",id);update.Parameters.AddWithValue("expected",states[id].Version);
                if(await update.ExecuteNonQueryAsync(ct)!=1) return new(409,"Version conflict.");
            }
            await tx.CommitAsync(ct);return new(204);
        } catch(PostgresException e) when(e.SqlState==PostgresErrorCodes.UndefinedTable) { throw new LiveDiningUnavailableException(); }
          catch(PostgresException e) when(e.SqlState==PostgresErrorCodes.UniqueViolation || e.SqlState==PostgresErrorCodes.DeadlockDetected || e.SqlState==PostgresErrorCodes.SerializationFailure) { return new(409,"Concurrent visit conflict."); }
    }
}
