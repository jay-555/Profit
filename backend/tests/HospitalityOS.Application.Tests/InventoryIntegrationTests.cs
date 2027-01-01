using HospitalityOS.Application.DTOs.Inventory;
using HospitalityOS.Domain.Constants;
using HospitalityOS.Infrastructure.Persistence;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

namespace HospitalityOS.Application.Tests;

public sealed class InventoryIntegrationFactAttribute : FactAttribute
{
    public InventoryIntegrationFactAttribute()
    {
        if (Environment.GetEnvironmentVariable("HOS_LIVE_TEST_DISPOSABLE") != "YES")
        {
            Skip = "Requires explicitly authorized disposable PostgreSQL database (HOS_LIVE_TEST_DISPOSABLE=YES).";
        }
    }
}

public class InventoryIntegrationTests
{
    [InventoryIntegrationFact]
    public async Task TenantIsolation_IdempotentRestock_Concurrency_And_AppendOnlyLedger()
    {
        var connectionString = Environment.GetEnvironmentVariable("HOS_LIVE_TEST_CONNECTION")
            ?? throw new InvalidOperationException("Set HOS_LIVE_TEST_CONNECTION for disposable database tests.");

        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["ConnectionStrings:DefaultConnection"] = AppLogin.For(connectionString)
            })
            .Build();

        var repo = new InventoryRepository(new NpgsqlDbConnectionFactory(config));
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(90));
        var ct = cts.Token;

        await using var db = new NpgsqlConnection(connectionString);
        await db.OpenAsync(ct);

        async Task<Guid> ScalarGuid(string sql, params (string, object)[] args)
        {
            await using var cmd = new NpgsqlCommand(sql, db);
            foreach (var (k, v) in args) cmd.Parameters.AddWithValue(k, v);
            return (Guid)(await cmd.ExecuteScalarAsync(ct))!;
        }

        // Seed two isolated tenants, two outlets, and one owner per tenant
        var tenantA = await ScalarGuid("INSERT INTO public.tenants(name, slug) VALUES(@n, @s) RETURNING id",
            ("n", "Inv Test A"), ("s", $"inv-a-{Guid.NewGuid():N}"[..16]));
        var tenantB = await ScalarGuid("INSERT INTO public.tenants(name, slug) VALUES(@n, @s) RETURNING id",
            ("n", "Inv Test B"), ("s", $"inv-b-{Guid.NewGuid():N}"[..16]));
        var outletA = await ScalarGuid("INSERT INTO public.outlets(tenant_id, name) VALUES(@t, 'Outlet A') RETURNING id", ("t", tenantA));
        var outletB = await ScalarGuid("INSERT INTO public.outlets(tenant_id, name) VALUES(@t, 'Outlet B') RETURNING id", ("t", tenantB));

        var supplierA = await repo.CreateSupplierAsync(tenantA, new UpsertInventorySupplierRequest("Supplier A"), ct);
        var itemA = await repo.CreateItemAsync(
            tenantA,
            new UpsertInventoryItemRequest("Paneer A", "PAN-A", "Dairy & Fresh", "kg", supplierA.Id, true, 10m, 4m),
            outletA,
            ct);
        var itemB = await repo.CreateItemAsync(
            tenantB,
            new UpsertInventoryItemRequest("Paneer B", "PAN-B", "Dairy & Fresh", "kg", null, true, 5m, 2m),
            outletB,
            ct);

        // 1. PostgreSQL rejects cross-tenant FK references directly at DB constraint level (23503)
        await using (var crossFk = new NpgsqlCommand(
            "INSERT INTO public.outlet_inventory_balances(tenant_id, outlet_id, inventory_item_id) VALUES(@tb, @oa, @ib)", db))
        {
            crossFk.Parameters.AddWithValue("tb", tenantB);
            crossFk.Parameters.AddWithValue("oa", outletA);
            // Use an unseeded outlet/item pair so uniqueness cannot mask the foreign key violation.
            crossFk.Parameters.AddWithValue("ib", itemB.Id);
            var ex = await Assert.ThrowsAsync<PostgresException>(() => crossFk.ExecuteNonQueryAsync(ct));
            Assert.Equal(PostgresErrorCodes.ForeignKeyViolation, ex.SqlState);
        }

        // 2. RLS isolates tenants at row level even on direct SQL queries with JWT claims
        var userA = Guid.NewGuid();
        var userB = Guid.NewGuid();
        await using (var setupUsers = new NpgsqlCommand(
            """
            INSERT INTO auth.users(id,email) VALUES (@ua, 'inventory-a@example.invalid'), (@ub, 'inventory-b@example.invalid');
            INSERT INTO public.tenant_members(tenant_id, user_id, role, is_active) VALUES (@ta, @ua, 'owner', true);
            INSERT INTO public.tenant_members(tenant_id, user_id, role, is_active) VALUES (@tb, @ub, 'owner', true);
            """, db))
        {
            setupUsers.Parameters.AddWithValue("ta", tenantA);
            setupUsers.Parameters.AddWithValue("ua", userA);
            setupUsers.Parameters.AddWithValue("tb", tenantB);
            setupUsers.Parameters.AddWithValue("ub", userB);
            await setupUsers.ExecuteNonQueryAsync(ct);
        }

        await using (var rlsTx = await db.BeginTransactionAsync(ct))
        await using (var setRole = new NpgsqlCommand(
            "SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claims', @claims, true);", db, rlsTx))
        {
            setRole.Parameters.AddWithValue("claims", $"{{\"sub\":\"{userA}\",\"role\":\"authenticated\"}}");
            await setRole.ExecuteNonQueryAsync(ct);

            await using var readCmd = new NpgsqlCommand("SELECT count(*) FROM public.inventory_items WHERE id = @ib", db, rlsTx);
            readCmd.Parameters.AddWithValue("ib", itemB.Id);
            Assert.Equal(0L, (long)(await readCmd.ExecuteScalarAsync(ct))!);
            readCmd.Parameters["ib"].Value = itemA.Id;
            Assert.Equal(1L, (long)(await readCmd.ExecuteScalarAsync(ct))!);
        }

        // 3. Concurrent duplicate restock retries with same idempotency key credit exactly once
        var key = $"idem-{Guid.NewGuid():N}";
        var retries = await Task.WhenAll(
            repo.ApplyInboundMovementAsync(tenantA, outletA, itemA.Id, 10m, 100m, InventoryMovementTypes.GrnReceipt, null, null, "Retry 1", null, key, ct),
            repo.ApplyInboundMovementAsync(tenantA, outletA, itemA.Id, 10m, 100m, InventoryMovementTypes.GrnReceipt, null, null, "Retry 2", null, key, ct));
        Assert.All(retries, r => Assert.True(r.Succeeded));

        var stockAfterRetry = (await repo.GetOutletStockAsync(tenantA, outletA, cancellationToken: ct)).Single(s => s.InventoryItemId == itemA.Id);
        Assert.Equal(10m, stockAfterRetry.QuantityOnHand);

        // 4. Concurrent distinct inbound movements both commit accurately
        await Task.WhenAll(
            repo.ApplyInboundMovementAsync(tenantA, outletA, itemA.Id, 4m, 110m, InventoryMovementTypes.Restock, null, null, "Batch 2", null, $"idem-{Guid.NewGuid():N}", ct),
            repo.ApplyInboundMovementAsync(tenantA, outletA, itemA.Id, 6m, 120m, InventoryMovementTypes.Restock, null, null, "Batch 3", null, $"idem-{Guid.NewGuid():N}", ct));
        var stockAfterConcurrent = (await repo.GetOutletStockAsync(tenantA, outletA, cancellationToken: ct)).Single(s => s.InventoryItemId == itemA.Id);
        Assert.Equal(20m, stockAfterConcurrent.QuantityOnHand);

        // 5. Stale stock-take expectedVersion fails with 409; current expectedVersion succeeds
        var stale = await repo.ApplyAdjustmentMovementAsync(
            tenantA, outletA, itemA.Id, InventoryMovementTypes.StockTake, 15m, "Stale audit", null, stockAfterConcurrent.Version - 1, ct);
        Assert.Equal(409, stale.StatusCode);

        var fresh = await repo.ApplyAdjustmentMovementAsync(
            tenantA, outletA, itemA.Id, InventoryMovementTypes.StockTake, 15m, "Valid audit", null, stockAfterConcurrent.Version, ct);
        Assert.True(fresh.Succeeded);
        Assert.Equal(15m, fresh.Data!.QuantityOnHand);

        // 6. Append-only ledger & ON DELETE RESTRICT protect inventory_movements from UPDATE or DELETE
        await using (var updCmd = new NpgsqlCommand("UPDATE public.inventory_movements SET reason = 'tamper' WHERE outlet_id = @o", db))
        {
            updCmd.Parameters.AddWithValue("o", outletA);
            var updEx = await Assert.ThrowsAsync<PostgresException>(() => updCmd.ExecuteNonQueryAsync(ct));
            Assert.Equal("55000", updEx.SqlState);
        }

        await using (var delItemCmd = new NpgsqlCommand("DELETE FROM public.inventory_items WHERE id = @id", db))
        {
            delItemCmd.Parameters.AddWithValue("id", itemA.Id);
            var delEx = await Assert.ThrowsAsync<PostgresException>(() => delItemCmd.ExecuteNonQueryAsync(ct));
            Assert.Equal(PostgresErrorCodes.ForeignKeyViolation, delEx.SqlState);
        }
    }
}
