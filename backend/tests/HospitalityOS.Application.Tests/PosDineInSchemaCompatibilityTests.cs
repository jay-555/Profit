using HospitalityOS.Application.Abstractions.Tenancy;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

public sealed class PosDineInSchemaCompatibilityTests
{
    [OrderDisposableFact]
    public async Task DineIn_Create_Succeeds_When_Order_Type_Column_Is_Missing()
    {
        var connection = Environment.GetEnvironmentVariable("HOS_ORDER_TEST_CONNECTION") ?? throw new InvalidOperationException("Set disposable connection.");
        var tenant = Guid.Parse(Environment.GetEnvironmentVariable("HOS_ORDER_TEST_TENANT")!);
        var actor = Guid.Parse(Environment.GetEnvironmentVariable("HOS_ORDER_TEST_OWNER")!);
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["ConnectionStrings:DefaultConnection"] = AppLogin.For(connection) }).Build();
        var orders = new OrderRepository(config);
        var dining = new LiveDiningRepository(config);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(60));
        var ct = timeout.Token;
        await using var db = new NpgsqlConnection(connection);
        await db.OpenAsync(ct);

        async Task<object?> Sql(string sql, params (string, object)[] args)
        {
            await using var cmd = new NpgsqlCommand(sql, db);
            foreach (var (name, value) in args) cmd.Parameters.AddWithValue(name, value);
            return await cmd.ExecuteScalarAsync(ct);
        }

        var outlet = Guid.Empty;
        try
        {
            outlet = (Guid)(await Sql("INSERT INTO public.outlets(tenant_id,name) VALUES(@t,@n) RETURNING id", ("t", tenant), ("n", "POS schema " + Guid.NewGuid())))!;
            var area = (Guid)(await Sql("INSERT INTO public.dining_areas(outlet_id,name) VALUES(@o,'POS') RETURNING id", ("o", outlet)))!;
            var table = (Guid)(await Sql("INSERT INTO public.dining_tables(outlet_id,area_id,label,seats) VALUES(@o,@a,'POS-1',4) RETURNING id", ("o", outlet), ("a", area)))!;
            Assert.Equal(204, (await dining.ChangeAsync(tenant, outlet, actor, table, LiveTableAction.Open, 0, 2, ct)).StatusCode);
            var session = (await dining.ReadAsync(tenant, outlet, actor, ct)).Single(x => x.TableId == table).SessionId!.Value;
            var order = Guid.NewGuid();
            var created = await orders.CreateAsync(tenant, outlet, actor, session, order, ct);
            Assert.Equal(201, created.StatusCode);
            Assert.Equal("draft", created.Order!.Status);
            Assert.Equal(session, created.Order.SessionId);
        }
        finally
        {
            if (outlet != Guid.Empty)
            {
                await using var cleanup = db.CreateCommand();
                cleanup.CommandText = """
                    DELETE FROM public.restaurant_order_events WHERE outlet_id=@o;
                    DELETE FROM public.restaurant_orders WHERE outlet_id=@o;
                    DELETE FROM public.dining_session_table_assignments WHERE outlet_id=@o;
                    DELETE FROM public.dining_sessions WHERE outlet_id=@o;
                    DELETE FROM public.live_dining_tables WHERE outlet_id=@o;
                    DELETE FROM public.dining_tables WHERE outlet_id=@o;
                    DELETE FROM public.dining_areas WHERE outlet_id=@o;
                    DELETE FROM public.outlets WHERE id=@o;
                    """;
                cleanup.Parameters.AddWithValue("o", outlet);
                await cleanup.ExecuteNonQueryAsync(CancellationToken.None);
            }
        }
    }
}
