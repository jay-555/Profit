using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

/// <summary>Takeaway sessions against a disposable database with takeaway_sessions.sql applied.</summary>
public class TakeawayIntegrationTests
{
    [LiveDiningIntegrationFact]
    public async Task TokensReplayOrdersAndClosure()
    {
        var connection=Environment.GetEnvironmentVariable("HOS_LIVE_TEST_CONNECTION")
            ?? throw new InvalidOperationException("Set disposable test connection.");
        var actor=Guid.Parse(Environment.GetEnvironmentVariable("HOS_LIVE_TEST_OWNER")!);
        var tenant=Guid.Parse(Environment.GetEnvironmentVariable("HOS_LIVE_TEST_TENANT")!);
        var config=new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?>{
            ["ConnectionStrings:DefaultConnection"]=AppLogin.For(connection)}).Build();
        var repo=new LiveDiningRepository(config);
        var orders=new OrderRepository(config);
        using var timeout=new CancellationTokenSource(TimeSpan.FromSeconds(90));
        var ct=timeout.Token;
        await using var db=new NpgsqlConnection(connection);
        await db.OpenAsync(ct);
        async Task<object?> Sql(string sql,params (string,object)[] args)
        {
            await using var cmd=new NpgsqlCommand(sql,db);
            foreach(var (name,value) in args)cmd.Parameters.AddWithValue(name,value);
            return await cmd.ExecuteScalarAsync(ct);
        }
        var outlets=new List<Guid>();
        try
        {
            async Task<Guid> Outlet(){
                var id=(Guid)(await Sql("INSERT INTO public.outlets(tenant_id,name) VALUES(@t,@n) RETURNING id",("t",tenant),("n","Takeaway test "+Guid.NewGuid())))!;
                outlets.Add(id);return id;
            }
            var o=await Outlet();var other=await Outlet();
            Assert.Empty(await repo.ReadTakeawaysAsync(tenant,o,actor,ct));
            await Assert.ThrowsAsync<LiveDiningAccessException>(()=>repo.ReadTakeawaysAsync(tenant,o,Guid.NewGuid(),ct));
            await Assert.ThrowsAsync<LiveDiningAccessException>(()=>repo.OpenTakeawayAsync(tenant,o,Guid.NewGuid(),Guid.NewGuid(),null,ct));
            Assert.Equal(400,(await repo.OpenTakeawayAsync(tenant,o,actor,Guid.Empty,null,ct)).StatusCode);
            Assert.Equal(400,(await repo.OpenTakeawayAsync(tenant,o,actor,Guid.NewGuid(),new("12",null),ct)).StatusCode);

            // Concurrent openings get distinct, consecutive tokens.
            var opA=Guid.NewGuid();var opB=Guid.NewGuid();
            var opened=await Task.WhenAll(repo.OpenTakeawayAsync(tenant,o,actor,opA,null,ct),repo.OpenTakeawayAsync(tenant,o,actor,opB,new("9876543210","Asha"),ct));
            Assert.All(opened,r=>{Assert.Equal(200,r.StatusCode);Assert.False(r.Replayed);});
            Assert.Equal(new[]{1,2},opened.Select(r=>r.Takeaway!.TokenNumber).OrderBy(x=>x).ToArray());
            var a=opened[0].Takeaway!;var b=opened[1].Takeaway!;
            Assert.Equal("Asha",b.CustomerName);

            // A retried request returns the same takeaway instead of a new token.
            var replay=await repo.OpenTakeawayAsync(tenant,o,actor,opA,null,ct);
            Assert.True(replay.Replayed);Assert.Equal(a.SessionId,replay.Takeaway!.SessionId);Assert.Equal(a.TokenNumber,replay.Takeaway.TokenNumber);

            // Tokens are per outlet.
            Assert.Equal(1,(await repo.OpenTakeawayAsync(tenant,other,actor,Guid.NewGuid(),null,ct)).Takeaway!.TokenNumber);
            var list=await repo.ReadTakeawaysAsync(tenant,o,actor,ct);
            Assert.Equal(new[]{a.SessionId,b.SessionId}.OrderBy(x=>x),list.Select(x=>x.SessionId).OrderBy(x=>x));

            // Orders attach to the takeaway session like any dining session, and block closing until finished.
            var order=Guid.NewGuid();
            Assert.Equal(201,(await orders.CreateAsync(tenant,o,actor,a.SessionId,order,ct)).StatusCode);
            Assert.Equal(409,(await repo.CloseTakeawayAsync(tenant,o,actor,a.SessionId,ct)).StatusCode);
            Assert.Equal(200,(await orders.CancelAsync(tenant,o,actor,order,0,"Customer left",ct)).StatusCode);
            Assert.Equal(204,(await repo.CloseTakeawayAsync(tenant,o,actor,a.SessionId,ct)).StatusCode);
            var again=await repo.CloseTakeawayAsync(tenant,o,actor,a.SessionId,ct);
            Assert.Equal(204,again.StatusCode);Assert.True(again.Replayed);
            Assert.Equal(404,(await repo.CloseTakeawayAsync(tenant,other,actor,b.SessionId,ct)).StatusCode);
            Assert.Equal(new[]{b.SessionId},(await repo.ReadTakeawaysAsync(tenant,o,actor,ct)).Select(x=>x.SessionId));
            // The next token keeps counting even after earlier takeaways close.
            Assert.Equal(3,(await repo.OpenTakeawayAsync(tenant,o,actor,Guid.NewGuid(),null,ct)).Takeaway!.TokenNumber);
            // A closed takeaway accepts no new orders.
            Assert.NotEqual(201,(await orders.CreateAsync(tenant,o,actor,a.SessionId,Guid.NewGuid(),ct)).StatusCode);
        }
        finally
        {
            await using var cleanup=db.CreateCommand();
            cleanup.CommandText="""
                DELETE FROM public.restaurant_order_events WHERE outlet_id=ANY(@ids);
                DELETE FROM public.restaurant_orders WHERE outlet_id=ANY(@ids);
                DELETE FROM public.dining_session_customers WHERE outlet_id=ANY(@ids);
                DELETE FROM public.dining_sessions WHERE outlet_id=ANY(@ids);
                DELETE FROM public.outlets WHERE id=ANY(@ids);
                """;
            cleanup.Parameters.AddWithValue("ids",outlets.ToArray());
            await cleanup.ExecuteNonQueryAsync(CancellationToken.None);
        }
    }
}
