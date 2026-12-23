using HospitalityOS.Application.Abstractions.Menu;
using Microsoft.Extensions.Configuration;
using Npgsql;

namespace HospitalityOS.Infrastructure.Persistence;

/// <summary>Every statement is scoped to the tenant as well as the outlet.</summary>
public sealed class OutletFavouritesRepository(IConfiguration configuration) : IOutletFavouritesRepository
{
    private readonly string connectionString = configuration.GetConnectionString("DefaultConnection")
        ?? throw new InvalidOperationException("ConnectionStrings:DefaultConnection must be configured.");

    public async Task<OutletFavourites> GetAsync(Guid tenantId, Guid outletId, CancellationToken ct)
    {
        try
        {
            await using var connection = await OpenAsync(ct);
            await using var command = Command(connection, """
                SELECT f.menu_item_id
                  FROM public.outlet_favourite_items f
                  JOIN public.menu_items i ON i.id = f.menu_item_id AND i.tenant_id = f.tenant_id AND i.archived_at IS NULL
                 WHERE f.tenant_id = @tenant AND f.outlet_id = @outlet
                 ORDER BY f.created_at, f.menu_item_id
                """, tenantId, outletId);
            var ids = new List<Guid>();
            await using var reader = await command.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct)) ids.Add(reader.GetGuid(0));
            return new OutletFavourites(true, ids);
        }
        catch (PostgresException e) when (e.SqlState == PostgresErrorCodes.UndefinedTable)
        {
            return new OutletFavourites(false, []);
        }
    }

    public async Task<FavouriteWriteResult> AddAsync(Guid tenantId, Guid outletId, Guid menuItemId, Guid userId, CancellationToken ct)
    {
        try
        {
            await using var connection = await OpenAsync(ct);
            // The SELECT proves the dish and the outlet both belong to this restaurant. A repeat keeps the first row.
            await using var command = Command(connection, """
                WITH dish AS (
                    SELECT i.id FROM public.menu_items i
                      JOIN public.outlets o ON o.id = @outlet AND o.tenant_id = @tenant
                     WHERE i.id = @item AND i.tenant_id = @tenant AND i.archived_at IS NULL
                ), added AS (
                    INSERT INTO public.outlet_favourite_items (tenant_id, outlet_id, menu_item_id, created_by)
                    SELECT @tenant, @outlet, id, @user FROM dish
                    ON CONFLICT (outlet_id, menu_item_id) DO NOTHING
                )
                SELECT count(*) FROM dish
                """, tenantId, outletId);
            command.Parameters.AddWithValue("item", menuItemId);
            command.Parameters.AddWithValue("user", userId);
            return Convert.ToInt64(await command.ExecuteScalarAsync(ct)) == 1 ? FavouriteWriteResult.Saved : FavouriteWriteResult.UnknownDish;
        }
        catch (PostgresException e) when (e.SqlState == PostgresErrorCodes.UndefinedTable)
        {
            return FavouriteWriteResult.NotSetUp;
        }
    }

    public async Task<FavouriteWriteResult> RemoveAsync(Guid tenantId, Guid outletId, Guid menuItemId, CancellationToken ct)
    {
        try
        {
            await using var connection = await OpenAsync(ct);
            await using var command = Command(connection,
                "DELETE FROM public.outlet_favourite_items WHERE tenant_id = @tenant AND outlet_id = @outlet AND menu_item_id = @item",
                tenantId, outletId);
            command.Parameters.AddWithValue("item", menuItemId);
            await command.ExecuteNonQueryAsync(ct);
            return FavouriteWriteResult.Saved;
        }
        catch (PostgresException e) when (e.SqlState == PostgresErrorCodes.UndefinedTable)
        {
            return FavouriteWriteResult.NotSetUp;
        }
    }

    private async Task<NpgsqlConnection> OpenAsync(CancellationToken ct)
    {
        var connection = new NpgsqlConnection(connectionString);
        await connection.OpenAsync(ct);
        return connection;
    }

    private static NpgsqlCommand Command(NpgsqlConnection connection, string sql, Guid tenantId, Guid outletId)
    {
        var command = new NpgsqlCommand(sql, connection);
        command.Parameters.AddWithValue("tenant", tenantId);
        command.Parameters.AddWithValue("outlet", outletId);
        return command;
    }
}
