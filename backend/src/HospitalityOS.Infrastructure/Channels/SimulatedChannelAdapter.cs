using HospitalityOS.Application.Abstractions.Channels;
using Microsoft.Extensions.Configuration;
using Npgsql;

namespace HospitalityOS.Infrastructure.Channels;

/// <summary>
/// Local stand-in for Swiggy, Zomato or a middleware provider. It records the outbound action
/// and does not call any aggregator API.
/// </summary>
public sealed class SimulatedChannelAdapter(IConfiguration configuration) : IChannelAdapter
{
    public string AdapterName => "simulated";

    public async Task SyncAsync(Guid tenant, Guid outlet, Guid channelOrderId, string action, CancellationToken ct)
    {
        var connectionString = configuration.GetConnectionString("DefaultConnection")
            ?? throw new InvalidOperationException("Missing database connection");
        await using var c = new NpgsqlConnection(connectionString);
        await c.OpenAsync(ct);
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO public.restaurant_channel_sync_log(tenant_id,outlet_id,channel_order_id,action,adapter,succeeded,detail)
            VALUES(@tenant,@outlet,@order,@action,'simulated',true,'Simulated channel accepted the status. No live aggregator was called.')
            """, c);
        cmd.Parameters.AddWithValue("tenant", tenant);
        cmd.Parameters.AddWithValue("outlet", outlet);
        cmd.Parameters.AddWithValue("order", channelOrderId);
        cmd.Parameters.AddWithValue("action", action);
        await cmd.ExecuteNonQueryAsync(ct);
    }
}
