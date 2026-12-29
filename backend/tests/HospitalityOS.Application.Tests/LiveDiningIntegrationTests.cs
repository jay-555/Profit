using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

public sealed class LiveDiningIntegrationFactAttribute : FactAttribute
{
    public LiveDiningIntegrationFactAttribute()
    {
        if(Environment.GetEnvironmentVariable("HOS_LIVE_TEST_DISPOSABLE")!="YES")
            Skip="Requires explicitly authorized disposable database.";
    }
}

public class LiveDiningIntegrationTests
{
    [LiveDiningIntegrationFact]
    public async Task LifecycleConcurrencyAndIsolation()
    {
        var connection=Environment.GetEnvironmentVariable("HOS_LIVE_TEST_CONNECTION")
            ?? throw new InvalidOperationException("Set disposable test connection.");
        var actor=Guid.Parse(Environment.GetEnvironmentVariable("HOS_LIVE_TEST_OWNER")!);
        var tenant=Guid.Parse(Environment.GetEnvironmentVariable("HOS_LIVE_TEST_TENANT")!);
        var config=new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?>{
            ["ConnectionStrings:DefaultConnection"]=AppLogin.For(connection)}).Build();
        var repo=new LiveDiningRepository(config);
        using var timeout=new CancellationTokenSource(TimeSpan.FromSeconds(90));
        var ct=timeout.Token;
        await using var db=new NpgsqlConnection(connection);
        await db.OpenAsync(ct);
        async Task<Guid> Insert(string sql,params (string,object)[] args)
        {
            await using var cmd=new NpgsqlCommand(sql,db);
            foreach(var (name,value) in args)cmd.Parameters.AddWithValue(name,value);
            return (Guid)(await cmd.ExecuteScalarAsync(ct))!;
        }
        var outlets=new List<Guid>();
        try
        {
            async Task<Guid> Outlet(){
                var id=await Insert("INSERT INTO public.outlets(tenant_id,name) VALUES(@t,@n) RETURNING id",("t",tenant),("n","Live test "+Guid.NewGuid()));
                outlets.Add(id);return id;
            }
            async Task<Guid> Area(Guid o)=>await Insert("INSERT INTO public.dining_areas(outlet_id,name) VALUES(@o,'Test') RETURNING id",("o",o));
            async Task<Guid> Table(Guid o,Guid a,int seats)=>await Insert("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(@o,@a,@n,@s) RETURNING id",("o",o),("a",a),("n",Guid.NewGuid().ToString()),("s",seats));
            var o=await Outlet();var other=await Outlet();var area=await Area(o);var otherArea=await Area(other);
            var a=await Table(o,area,4);var b=await Table(o,area,4);var c=await Table(o,area,4);var small=await Table(o,area,2);var foreign=await Table(other,otherArea,4);
            async Task<LiveTableDto> Row(Guid id)=>(await repo.ReadAsync(tenant,o,actor,ct)).Single(x=>x.TableId==id);
            Task<LiveTableResult> Change(Guid id,LiveTableAction action,long v,int? guests=null)=>repo.ChangeAsync(tenant,o,actor,id,action,v,guests,ct);
            Assert.DoesNotContain(await repo.ReadAsync(tenant,o,actor,ct),x=>x.TableId==foreign);
            await Assert.ThrowsAsync<LiveDiningAccessException>(()=>repo.ReadAsync(tenant,o,Guid.NewGuid(),ct));
            await Assert.ThrowsAsync<LiveDiningAccessException>(()=>repo.ReadAsync(Guid.NewGuid(),o,actor,ct));
            Assert.Equal(404,(await Change(foreign,LiveTableAction.Open,0,2)).StatusCode);
            var opens=await Task.WhenAll(Change(a,LiveTableAction.Open,0,4),Change(a,LiveTableAction.Open,0,4));
            Assert.Equal(new[]{204,409},opens.Select(x=>x.StatusCode).OrderBy(x=>x).ToArray());
            var session=(await Row(a)).SessionId;Assert.NotNull(session);
            // Reserved scoped grants must remain denied even while a real legacy
            // opening is racing for the same table. Do not activate permissions in CI.
            var operation=Guid.NewGuid();
            var scoped=Task.Run(async ()=>await Assert.ThrowsAsync<LiveDiningAccessException>(
                ()=>repo.OpenScopedSessionAsync(tenant,o,actor,b,0,2,new("9876543210",null),ct,operation)),ct);
            var legacy=Change(b,LiveTableAction.Open,0,4);
            await scoped;
            Assert.Equal(204,(await legacy).StatusCode);
            await using(var count=new NpgsqlCommand("""
                SELECT (SELECT count(*) FROM public.dining_sessions WHERE tenant_id=@t AND outlet_id=@o AND table_id=@b),
                       (SELECT count(*) FROM public.waiter_opening_operations WHERE tenant_id=@t AND outlet_id=@o)
                """,db))
            {
                count.Parameters.AddWithValue("t",tenant);count.Parameters.AddWithValue("o",o);count.Parameters.AddWithValue("b",b);
                await using var rd=await count.ExecuteReaderAsync(ct);
                Assert.True(await rd.ReadAsync(ct));Assert.Equal(1L,rd.GetInt64(0));Assert.Equal(0L,rd.GetInt64(1));
            }
            Assert.Equal(400,(await repo.TransferAsync(tenant,o,actor,a,small,1,0,ct)).StatusCode);
            Assert.Equal(404,(await repo.TransferAsync(tenant,o,actor,a,foreign,1,0,ct)).StatusCode);
            Assert.Equal(session,(await Row(a)).SessionId);Assert.Equal(0L,(await Row(small)).Version);
            var transfers=await Task.WhenAll(repo.TransferAsync(tenant,o,actor,a,c,1,0,ct),repo.TransferAsync(tenant,o,actor,b,c,1,0,ct));
            Assert.Equal(new[]{204,409},transfers.Select(x=>x.StatusCode).OrderBy(x=>x).ToArray());
            var winner=transfers[0].StatusCode==204?a:b;
            var loser=winner==a?b:a;
            var moved=await Row(c);Assert.NotNull(moved.SessionId);
            Assert.Equal("cleaning",(await Row(winner)).Status);
            Assert.Equal("occupied",(await Row(loser)).Status);
            Assert.Equal(204,(await Change(winner,LiveTableAction.Ready,2)).StatusCode);
            Assert.Equal(204,(await Change(winner,LiveTableAction.Open,3,1)).StatusCode);
            Assert.Equal(409,(await repo.ReleaseAsync(tenant,o,actor,c,moved.Version,ct)).StatusCode);
            Assert.Equal(204,(await repo.MergeAsync(tenant,o,actor,c,small,moved.Version,0,ct)).StatusCode);
            Assert.Equal(moved.SessionId,(await Row(small)).SessionId);
            Assert.Equal(409,(await Change(c,LiveTableAction.Close,moved.Version)).StatusCode);
            Assert.Equal(400,(await repo.ReleaseAsync(tenant,o,actor,c,(await Row(c)).Version,ct)).StatusCode);
            Assert.Equal(204,(await repo.ReleaseAsync(tenant,o,actor,small,(await Row(small)).Version,ct)).StatusCode);
            Assert.Equal("cleaning",(await Row(small)).Status);
            Assert.Equal(204,(await Change(small,LiveTableAction.Ready,(await Row(small)).Version)).StatusCode);
            Assert.Equal(204,(await repo.MergeAsync(tenant,o,actor,c,small,(await Row(c)).Version,(await Row(small)).Version,ct)).StatusCode);
            Assert.Equal(204,(await Change(c,LiveTableAction.Close,(await Row(c)).Version)).StatusCode);
            Assert.All(new[]{await Row(c),await Row(small)},x=>{Assert.Equal("available",x.Status);Assert.Null(x.SessionId);});
            await using var history=new NpgsqlCommand("SELECT count(*) FROM public.dining_session_table_assignments WHERE session_id=@s AND released_at IS NOT NULL",db);
            history.Parameters.AddWithValue("s",moved.SessionId!.Value);
            Assert.Equal(4L,(long)(await history.ExecuteScalarAsync(ct))!);
        }
        finally
        {
            // Only remove outlets created by this test. Never run against production.
            await using var cleanup=db.CreateCommand();
            cleanup.CommandText="DELETE FROM public.dining_session_table_assignments WHERE outlet_id=ANY(@ids); DELETE FROM public.dining_sessions WHERE outlet_id=ANY(@ids); DELETE FROM public.live_dining_tables WHERE outlet_id=ANY(@ids); DELETE FROM public.outlets WHERE id=ANY(@ids);";
            cleanup.Parameters.AddWithValue("ids",outlets.ToArray());
            await cleanup.ExecuteNonQueryAsync(CancellationToken.None);
        }
    }
}
