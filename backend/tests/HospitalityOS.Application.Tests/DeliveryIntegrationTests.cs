using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

/// <summary>Delivery sessions against a disposable database with delivery_orders.sql applied.</summary>
public class DeliveryIntegrationTests
{
    [LiveDiningIntegrationFact]
    public async Task OpensWithCustomerAndAddressThenClosesLikeTakeaway()
    {
        var connection = Environment.GetEnvironmentVariable("HOS_LIVE_TEST_CONNECTION")
            ?? throw new InvalidOperationException("Set disposable test connection.");
        var actor = Guid.Parse(Environment.GetEnvironmentVariable("HOS_LIVE_TEST_OWNER")!);
        var tenant = Guid.Parse(Environment.GetEnvironmentVariable("HOS_LIVE_TEST_TENANT")!);
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["ConnectionStrings:DefaultConnection"] = AppLogin.For(connection)
        }).Build();
        var repo = new LiveDiningRepository(config);
        var orders = new OrderRepository(config);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(90));
        var ct = timeout.Token;
        await using var db = new NpgsqlConnection(connection);
        await db.OpenAsync(ct);
        async Task<object?> Sql(string sql, params (string, object)[] args)
        {
            await using var cmd = new NpgsqlCommand(sql, db);
            foreach (var (name, value) in args) cmd.Parameters.AddWithValue(name, value);
            return await cmd.ExecuteScalarAsync(ct);
        }
        if (await Sql("SELECT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='dining_sessions' AND column_name='delivery_address')") is not true)
            return;

        var outlets = new List<Guid>();
        try
        {
            var outlet = (Guid)(await Sql("INSERT INTO public.outlets(tenant_id,name) VALUES(@t,@n) RETURNING id", ("t", tenant), ("n", "Delivery test " + Guid.NewGuid())))!;
            outlets.Add(outlet);
            Assert.Empty(await repo.ReadDeliveriesAsync(tenant, outlet, actor, ct));
            Assert.Equal(400, (await repo.OpenDeliveryAsync(tenant, outlet, actor, Guid.NewGuid(), new("9876543210", "Asha"), "Rd", ct)).StatusCode);
            Assert.Equal(400, (await repo.OpenDeliveryAsync(tenant, outlet, actor, Guid.NewGuid(), new("9876543210", null), "12 MG Road, Jaipur", ct)).StatusCode);

            var op = Guid.NewGuid();
            var opened = await repo.OpenDeliveryAsync(tenant, outlet, actor, op, new("9876543210", "Asha"), "12 MG Road, Jaipur", ct);
            Assert.Equal(200, opened.StatusCode);
            Assert.Equal(1, opened.Delivery!.TokenNumber);
            Assert.Equal("Asha", opened.Delivery.CustomerName);
            Assert.Equal("12 MG Road, Jaipur", opened.Delivery.Address);

            var replay = await repo.OpenDeliveryAsync(tenant, outlet, actor, op, new("9876543210", "Asha"), "12 MG Road, Jaipur", ct);
            Assert.True(replay.Replayed);
            Assert.Equal(opened.Delivery.SessionId, replay.Delivery!.SessionId);

            var order = Guid.NewGuid();
            Assert.Equal(201, (await orders.CreateAsync(tenant, outlet, actor, opened.Delivery.SessionId, order, ct)).StatusCode);
            Assert.Equal("delivery", await Sql("SELECT order_type FROM public.restaurant_orders WHERE id=@id", ("id", order)));
            Assert.Equal(409, (await repo.CloseDeliveryAsync(tenant, outlet, actor, opened.Delivery.SessionId, ct)).StatusCode);
            Assert.Equal(200, (await orders.CancelAsync(tenant, outlet, actor, order, 0, "Customer cancelled", ct)).StatusCode);
            Assert.Equal(204, (await repo.CloseDeliveryAsync(tenant, outlet, actor, opened.Delivery.SessionId, ct)).StatusCode);
            Assert.Empty(await repo.ReadDeliveriesAsync(tenant, outlet, actor, ct));
        }
        finally
        {
            await using var cleanup = db.CreateCommand();
            cleanup.CommandText = """
                DELETE FROM public.restaurant_order_events WHERE outlet_id=ANY(@ids);
                DELETE FROM public.restaurant_orders WHERE outlet_id=ANY(@ids);
                DELETE FROM public.dining_session_customers WHERE outlet_id=ANY(@ids);
                DELETE FROM public.dining_sessions WHERE outlet_id=ANY(@ids);
                DELETE FROM public.outlets WHERE id=ANY(@ids);
                """;
            cleanup.Parameters.AddWithValue("ids", outlets.ToArray());
            await cleanup.ExecuteNonQueryAsync(CancellationToken.None);
        }
    }
}
